import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ApplicationSummarySchema } from "@overture/shared";
import { z } from "zod";

import { startEngine } from "./m1-engine.ts";
import type { EngineHandle } from "./m1-engine.ts";

/**
 * The Ready screen in a real browser against a seeded engine (Overture's approval table, `docs/SPEC.md` §2, §9).
 * Every row shows a real card; Approve asks first and then goes through the engine's approve endpoint; nothing is
 * submitted to an application site. Skip sends the engine's reject after a short Undo window.
 */

const REPO = join(import.meta.dirname, "..", "..");

const SeedReceiptSchema = z.object({
  cards: z.array(
    z.object({
      applicationId: z.string(),
      company: z.string(),
      coverLetter: z.string().nullable(),
      emptyRequiredField: z.string().nullable(),
      guessField: z.string().nullable(),
      score: z.number().nullable(),
      title: z.string(),
    }),
  ),
  dbPath: z.string(),
  directory: z.string(),
  key: z.string(),
});

type SeedReceipt = z.output<typeof SeedReceiptSchema>;

const ReadyListSchema = z.array(ApplicationSummarySchema);

let seeded: SeedReceipt | undefined;
let engine: EngineHandle | undefined;

function bunBinary(): string {
  const real = join(
    process.env["HOME"] ?? "/home/ubuntu",
    ".bun",
    "bin",
    "bun",
  );

  return existsSync(real) ? real : "bun";
}

function runSeedScript(args: readonly string[]): string {
  const child = spawnSync(
    bunBinary(),
    [join(REPO, "tests", "e2e", "m1-review-seed-cli.ts"), ...args],
    { cwd: REPO, encoding: "utf8" },
  );

  if (child.status !== 0) {
    throw new Error(`the seed script failed: ${child.stderr}`);
  }

  return child.stdout.trim();
}

test.beforeAll(async () => {
  const receipt = SeedReceiptSchema.parse(JSON.parse(runSeedScript(["seed"])));

  seeded = receipt;
  engine = await startEngine({
    dbPath: receipt.dbPath,
    key: new Uint8Array(Buffer.from(receipt.key, "base64")),
    port: 0,
  });
});

test.afterAll(async () => {
  await engine?.stop();

  if (seeded !== undefined) {
    runSeedScript(["cleanup", "--dir", seeded.directory]);
  }
});

function runningSeed(): SeedReceipt {
  if (seeded === undefined) {
    throw new Error("the seed has not run");
  }

  return seeded;
}

function runningEngine(): EngineHandle {
  if (engine === undefined) {
    throw new Error("the engine is not running");
  }

  return engine;
}

async function openApp(page: Page): Promise<void> {
  const running = runningEngine();

  await page.addInitScript(
    (config) => {
      Object.defineProperty(globalThis, "overture", {
        configurable: true,
        value: config,
      });
    },
    {
      engineBaseUrl: running.url,
      engineToken: running.token,
      serverOrigin: "http://127.0.0.1:9",
      serverToken: "",
    },
  );

  // The engine answers every application read for real; only the session and the onboarding flag are fixtures, so a
  // browser lands on Ready instead of the sign-in page (`§11.1`).
  await page.route(`${running.url}/api/v1/me`, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        aiBudgetLeftMicros: 1_000_000,
        limits: {
          applications: 250,
          dailyCap: 10,
          dailyLimitEditable: true,
          periodDays: 30,
        },
        plan: "month",
        usedPeriod: 0,
        usedToday: 0,
        user: {
          email: "reviewer@example.test",
          id: "user_fixture",
          name: "Sample Reviewer",
        },
      }),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.route(`${running.url}/api/v1/onboarding`, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        gapsDone: true,
        planChosen: true,
        preferencesSaved: true,
        resumeUploaded: true,
        signedIn: true,
        started: true,
      }),
      contentType: "application/json",
      status: 200,
    });
  });
}

async function readyStates(): Promise<{ id: string; state: string }[]> {
  const running = runningEngine();

  const response = await fetch(`${running.url}/api/v1/applications`, {
    headers: { authorization: `Bearer ${running.token}` },
  });

  expect(response.status).toBe(200);

  return ReadyListSchema.parse(await response.json()).map((application) => ({
    id: application.id,
    state: application.state,
  }));
}

/**
 * @param page The Ready page.
 * @param title The role title, matched exactly so "Platform Engineer" does not match "Staff Platform Engineer".
 * @returns The table row for that role.
 */
function rowFor(page: Page, title: string) {
  return page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
}

/** Cards a test has already sent, so the next test picks a different one. */
const usedCards: string[] = [];

/**
 * @param exclude Application ids to skip.
 * @returns The first still-ready card whose required answers are all filled.
 */
async function approvableCard(
  exclude: readonly string[],
): Promise<SeedReceipt["cards"][number]> {
  const ready = (await readyStates()).filter(
    (entry) => entry.state === "ready",
  );

  const card = runningSeed().cards.find(
    (candidate) =>
      candidate.emptyRequiredField === null &&
      !exclude.includes(candidate.applicationId) &&
      ready.some((entry) => entry.id === candidate.applicationId),
  );

  if (card === undefined) {
    throw new Error("no ready card with every required answer filled is left");
  }

  return card;
}

test("every Ready row shows its own card with Approve, Inspect and Skip", async ({
  page,
}) => {
  test.setTimeout(180_000);

  const seed = runningSeed();

  const ready = (await readyStates()).filter(
    (entry) => entry.state === "ready",
  );

  await openApp(page);
  await page.goto("/ready");

  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Approval Queue",
  );
  await expect(page.locator("article")).toHaveCount(ready.length);

  const readySeeds = seed.cards.filter((candidate) =>
    ready.some((entry) => entry.id === candidate.applicationId),
  );

  await Promise.all(
    readySeeds.map(async (card) => {
      const row = rowFor(page, card.title);

      // Overture's table keeps every ready application its own row: one Approve, one Inspect and one Skip, and the
      // approval is always the person's own click, never automatic (`docs/SPEC.md` §2).
      await expect(row).toHaveCount(1);
      await expect(
        row.getByRole("button", { name: "Approve", exact: true }),
      ).toHaveCount(1);
      await expect(
        row.getByRole("button", { name: `Inspect ${card.company}` }),
      ).toHaveCount(1);
      await expect(
        row.getByRole("button", { name: "Skip", exact: true }),
      ).toHaveCount(1);
    }),
  );
});

test("Inspect opens the prepared answers and the reasons the engine flagged", async ({
  page,
}) => {
  test.setTimeout(180_000);

  const seed = runningSeed();
  const withLetter = seed.cards.find((card) => card.coverLetter !== null);

  if (withLetter === undefined) {
    throw new Error("the seed has no card with a cover letter");
  }

  await openApp(page);
  await page.goto("/ready");

  await rowFor(page, withLetter.title)
    .getByRole("button", { name: `Inspect ${withLetter.company}` })
    .click();

  const drawer = page.getByRole("dialog");

  // The drawer shows the answers the engine will send, each with the place it came from, and every reason the engine
  // flagged on this posting. Approve stays inside it, so the person reads before they approve (`docs/SPEC.md` §2, §8).
  await expect(drawer).toContainText("Prepared answers");
  await expect(drawer).toContainText("jordan.avery@example.test");
  // With a written cover letter on the card, the saved answers list shows four at first; open the rest.
  await drawer.getByRole("button", { name: /Show more/u }).click();
  await expect(drawer).toContainText(
    "Are you legally authorized to work in Canada?",
  );
  await expect(drawer).toContainText("What changed");
  await expect(drawer).toContainText(
    (withLetter.coverLetter ?? "").slice(0, 40),
  );
  await expect(
    drawer.getByRole("button", { name: "Approve", exact: true }),
  ).toBeVisible();
});

test("Approve asks first, then sends only the card that was confirmed", async ({
  page,
}) => {
  test.setTimeout(180_000);

  const card = await approvableCard(usedCards);
  usedCards.push(card.applicationId);

  await openApp(page);
  await page.goto("/ready");

  const row = rowFor(page, card.title);

  await row.getByRole("button", { name: "Approve" }).click();

  const dialog = page.getByRole("dialog", {
    name: `Approve application to ${card.company}`,
  });

  await expect(dialog).toBeVisible();

  const before = await readyStates();

  expect(before.find((entry) => entry.id === card.applicationId)?.state).toBe(
    "ready",
  );

  await dialog.getByRole("button", { name: "Approve & schedule" }).click();

  await expect(
    page.getByText(`Scheduled to send to ${card.company}.`),
  ).toBeVisible();

  const after = await readyStates();

  expect(after.find((entry) => entry.id === card.applicationId)?.state).toBe(
    "approved",
  );
});

test("Cancelling the confirmation sends nothing", async ({ page }) => {
  test.setTimeout(180_000);

  const card = await approvableCard(usedCards);
  usedCards.push(card.applicationId);

  await openApp(page);
  await page.goto("/ready");

  await rowFor(page, card.title)
    .getByRole("button", { name: "Approve" })
    .click();
  await page.getByRole("button", { name: "Cancel" }).click();

  const states = await readyStates();

  expect(
    states.find((entry) => entry.id === card.applicationId)?.state,
  ).not.toBe("approved");
});

test("Skip hides the card, Undo keeps it, and a skip that stands is rejected", async ({
  page,
}) => {
  test.setTimeout(180_000);

  const seed = runningSeed();

  const ready = (await readyStates()).filter(
    (entry) => entry.state === "ready",
  );

  const card = seed.cards.find(
    (candidate) =>
      !usedCards.includes(candidate.applicationId) &&
      ready.some((entry) => entry.id === candidate.applicationId),
  );

  if (card === undefined) {
    throw new Error("no ready card is left to skip");
  }

  usedCards.push(card.applicationId);

  await openApp(page);
  await page.goto("/ready");

  await expect(rowFor(page, card.title)).toHaveCount(1);
  const countBefore = await page.locator("article").count();

  await rowFor(page, card.title).getByRole("button", { name: "Skip" }).click();

  await expect(page.locator("article")).toHaveCount(countBefore - 1);
  await expect(page.getByText(`Skipped ${card.company}.`)).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();

  await expect(rowFor(page, card.title)).toHaveCount(1);

  await rowFor(page, card.title).getByRole("button", { name: "Skip" }).click();

  await expect
    .poll(
      async () =>
        (await readyStates()).find((entry) => entry.id === card.applicationId)
          ?.state,
      {
        timeout: 15_000,
      },
    )
    .toBe("rejected");
});
