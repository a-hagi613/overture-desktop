import { createServer } from "node:http";
import type { Server } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  hashAnswers,
} from "@overture/shared";
import { z } from "zod";

import { startEngine } from "./m1-engine.ts";
import type { EngineHandle } from "./m1-engine.ts";

/**
 * The M1 review slice in a real browser against a real engine (`docs/SPEC.md` §6, §8, §9, §21, checkpoint M1).
 *
 * The engine is seeded through the P4 prep seam with PII-free Greenhouse cards, then the spec walks the actual UI:
 * queue order, keys and swipe, edit + Remember, reject with a reason, Approve gating, the board, the timeline,
 * Needs you, Health, the view-only Live panel, and finally restart recovery. Nothing is ever submitted.
 */

test.describe.configure({ mode: "serial" });

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
  "m1",
);

const SERVER_STUB_PORT = 8799;

const REPO = join(import.meta.dirname, "..", "..");

/** The receipt the Bun seed script prints; the engine then runs exactly as a fresh install would. */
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
  fillingId: z.string(),
  key: z.string(),
  needsYouId: z.string(),
});

type SeedReceipt = z.output<typeof SeedReceiptSchema>;

let seeded: SeedReceipt | undefined;
let engine: EngineHandle | undefined;
let stub: Server | undefined;
const serverCalls: string[] = [];
const pageRequests: string[] = [];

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

  const server = createServer((request, response) => {
    serverCalls.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });

  stub = server;

  await new Promise<void>((resolve) => {
    server.listen(SERVER_STUB_PORT, "127.0.0.1", resolve);
  });

  mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.afterAll(async () => {
  await engine?.stop();

  await new Promise<void>((resolve) => {
    if (stub === undefined) {
      resolve();

      return;
    }

    stub.close(() => resolve());
  });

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
      serverOrigin: `http://127.0.0.1:${String(SERVER_STUB_PORT)}`,
      serverToken: "",
    },
  );

  page.on("request", (request) => {
    pageRequests.push(request.url());
  });
}

async function api<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const running = runningEngine();

  const response = await fetch(`${running.url}${path}`, {
    headers: { authorization: `Bearer ${running.token}` },
  });

  expect(response.status).toBe(200);

  return schema.parse(await response.json());
}

/**
 * Swipes the card with a real `TouchEvent`, since Playwright has no swipe helper.
 * @param page The page on the review screen.
 * @param direction Left rejects (after the reason prompt), right moves on.
 */
async function swipeCard(
  page: Page,
  direction: "left" | "right",
): Promise<void> {
  await page.evaluate((dir) => {
    const card = document.querySelector('[data-testid="review-card"]');

    if (!(card instanceof HTMLElement)) {
      throw new TypeError("the review card is not on screen");
    }

    const rect = card.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    const startX = dir === "left" ? rect.right - 20 : rect.left + 20;
    const endX = dir === "left" ? rect.left + 20 : rect.right - 20;

    const touch = (x: number): Touch =>
      new Touch({ clientX: x, clientY: y, identifier: 1, target: card });

    const fire = (type: string, x: number, active: boolean): void => {
      card.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          changedTouches: [touch(x)],
          targetTouches: active ? [touch(x)] : [],
          touches: active ? [touch(x)] : [],
        }),
      );
    };

    fire("touchstart", startX, true);
    fire("touchend", endX, false);
  }, direction);
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate((value) => {
    localStorage.setItem("overture.theme", value);
  }, theme);
}

test("reviewing, remembering, rejecting and approving real cards, with nothing submitted", async ({
  page,
}) => {
  test.setTimeout(300_000);

  const seed = runningSeed();

  await openApp(page);

  const example = seed.cards.find((card) => card.company === "Example Labs");

  const fabrikam = seed.cards.find(
    (card) => card.company === "Fabrikam Health",
  );

  const contoso = seed.cards.find(
    (card) => card.company === "Contoso Analytics",
  );

  if (
    example === undefined ||
    fabrikam === undefined ||
    contoso === undefined
  ) {
    throw new Error("the seed is missing a review card");
  }

  // 1. Queue order: the best score first, even though it was inserted first (§8 step 6).
  await page.goto("/review");
  await expect(page.getByTestId("review-card")).toContainText("Example Labs");

  const queue: string[] = [];

  const companyOf = async (): Promise<string> =>
    (
      (await page
        .getByTestId("review-card")
        .locator("p")
        .first()
        .textContent()) ?? ""
    ).trim();

  queue.push(await companyOf());
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("review-card")).toContainText(
    "Fabrikam Health",
  );
  queue.push(await companyOf());
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("review-card")).toContainText(
    "Contoso Analytics",
  );
  queue.push(await companyOf());

  expect(queue).toEqual([
    "Example Labs",
    "Fabrikam Health",
    "Contoso Analytics",
  ]);

  await page.goto("/review");
  await expect(page.getByTestId("review-card")).toContainText("Example Labs");

  // 2. The card shows a ⚠️ guess, the knockout screens, the cover letter and the empty required question.
  await expect(
    page.getByTestId("review-card").getByText("Guessed").first(),
  ).toBeVisible();
  await expect(
    page.getByTestId("review-card").getByTestId("knockout-flag").first(),
  ).toBeVisible();
  await page
    .getByTestId("review-card")
    .locator("summary", { hasText: "Cover letter" })
    .click();
  await expect(
    page.locator("details[open]").getByText("payments API", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByTestId("review-card").getByText("Required and empty"),
  ).toBeVisible();
  await expect(page.getByTestId("approve")).toBeDisabled();
  await expect(
    page.getByText("Fill every required answer to approve."),
  ).toBeVisible();

  // The engine refuses an Approve that skips the blank required answer, even with the displayed hash.
  const displayed = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  const engineNow = runningEngine();

  const refused = await fetch(
    `${engineNow.url}/api/v1/applications/${example.applicationId}/approve`,
    {
      body: JSON.stringify({ answersHash: hashAnswers(displayed.answers) }),
      headers: {
        authorization: `Bearer ${engineNow.token}`,
        "content-type": "application/json",
      },
      method: "POST",
    },
  );

  expect(refused.status).toBe(409);

  // 3. Screenshots at both widths, light and dark.
  const viewports = [
    { height: 900, name: "1280", width: 1280 },
    { height: 844, name: "390", width: 390 },
  ] as const;

  const captureScreenshots = async (position: number): Promise<void> => {
    if (position >= viewports.length * 2) {
      return;
    }

    const theme = position < viewports.length ? "light" : "dark";
    const viewport = viewports[position % viewports.length];

    if (viewport === undefined) {
      return;
    }

    if (position % viewports.length === 0) {
      await setTheme(page, theme);
      await page.reload();
      await expect(page.getByTestId("review-card")).toBeVisible();
    }

    await page.setViewportSize({
      height: viewport.height,
      width: viewport.width,
    });
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, `review-${viewport.name}-${theme}.png`),
    });

    await captureScreenshots(position + 1);
  };

  await captureScreenshots(0);

  await page.setViewportSize({ height: 900, width: 1280 });
  await setTheme(page, "light");
  await page.reload();
  await expect(page.getByTestId("review-card")).toContainText("Example Labs");

  // 4. The keyboard's → moves on, and the next two cards keep their own flags (§9).
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("review-card")).toContainText(
    "Fabrikam Health",
  );
  await expect(
    page.getByTestId("review-card").getByTestId("knockout-flag"),
  ).toHaveCount(0);

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("review-card")).toContainText(
    "Contoso Analytics",
  );
  await expect(
    page.getByTestId("review-card").getByTestId("knockout-flag").first(),
  ).toBeVisible();

  // 5. A left swipe opens the reject prompt; R also opens it, and the reason reaches the timeline.
  await swipeCard(page, "left");
  await expect(page.getByTestId("reject-form")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("reject-form")).toHaveCount(0);

  const reason = "The clearance requirement is a hard no for me.";

  await page.keyboard.press("r");
  await page.getByLabel("Why are you rejecting this job?").fill(reason);
  await page.getByTestId("confirm-reject").click();

  await expect
    .poll(
      async () =>
        (
          await api(
            `/api/v1/applications/${contoso.applicationId}`,
            ApplicationDetailSchema,
          )
        ).state,
    )
    .toBe("rejected");

  const rejected = await api(
    `/api/v1/applications/${contoso.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(rejected.timeline.at(-1)?.summary).toContain(reason);
  expect(rejected.submittedAt).toBeNull();

  // 6. E opens the edit form; filling the empty required question enables Approve.
  await page.goto("/review");
  await expect(page.getByTestId("review-card")).toContainText("Example Labs");
  await page.keyboard.press("e");
  await expect(page.getByTestId("edit-form")).toBeVisible();
  await page
    .getByTestId("edit-form")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(page.getByTestId("edit-form")).toHaveCount(0);

  await page.getByTestId("edit").click();
  await page
    .getByLabel("What is your favourite testing framework, and why?")
    .fill("Vitest, because it is fast.");
  await page
    .locator("div.space-y-1", {
      has: page.locator("#edit-question_11"),
    })
    .getByRole("checkbox")
    .check();
  await page.getByTestId("save-edits").click();

  await expect(page.getByTestId("approve")).toBeEnabled();

  const running = runningEngine();

  const bankResponse = await fetch(`${running.url}/api/v1/question-bank`, {
    headers: { authorization: `Bearer ${running.token}` },
  });

  expect(await bankResponse.text()).toContain("Vitest, because it is fast.");

  await page.screenshot({
    path: join(SCREENSHOT_DIR, "review-filled-1280-light.png"),
  });

  // 7. A approves, and the stored answers hash is exactly the one the card approved (§6, §9).
  await page.keyboard.press("a");

  await expect
    .poll(
      async () =>
        (
          await api(
            `/api/v1/applications/${example.applicationId}`,
            ApplicationDetailSchema,
          )
        ).state,
    )
    .toBe("approved");

  const approved = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(approved.approvedHash).toBe(hashAnswers(approved.answers));
  expect(approved.submittedAt).toBeNull();

  // 8. The board moves the card to Approved / Queued and keeps the rejection in Rejected / Closed. The seeded
  //    mid-fill card was recovered to `queued` (§6) and then parked by the submit executor: this development build
  //    may only submit to a fixture host, and the seeded board is a real ATS host (§2 rule 8).
  await page.goto("/board");
  const queueLane = page.getByTestId("tracker-lane-queue");
  await expect(queueLane).toContainText("Example Labs");
  await expect(queueLane).toContainText("Queued · next in line");
  await expect(queueLane).toContainText("Demo Works");
  await expect(queueLane).toContainText("Fabrikam Health");
  await page.getByRole("button", { name: /^Show closed/u }).click();
  await expect(page.getByTestId("tracker-lane-closed")).toContainText(
    "Contoso Analytics",
  );

  // The guard parked the recovered card with a reason the user can read, and the browser was never opened.
  const parked = await api(
    `/api/v1/applications/${seed.fillingId}`,
    ApplicationDetailSchema,
  );

  expect(parked.state).toBe("needs_you");
  expect(parked.needsYouReason).toBe("adapter_error");
  expect(parked.timeline.map((event) => event.summary)).toEqual(
    expect.arrayContaining([
      "recovered filling -> queued",
      "submission blocked: a development build may only submit to fixture hosts",
    ]),
  );
  expect(parked.submittedAt).toBeNull();

  await page.setViewportSize({ height: 900, width: 1280 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "board-1280-light.png"),
  });

  // The lanes keep DESIGN's 264px minimum and scroll in their own box; a wide window shows all six.
  await page.setViewportSize({ height: 1000, width: 1920 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "board-1920-light.png"),
  });
  await page.setViewportSize({ height: 844, width: 390 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "board-390-light.png"),
  });
  await page.setViewportSize({ height: 900, width: 1280 });

  // 9. The timeline shows the approval, and the Live panel waits with no page to stream and no controls until a
  //    frame arrives (§10.6); take-over only exists while the engine has a page open.
  await page.goto(`/applications/${example.applicationId}`);
  await expect(page.getByTestId("timeline-event").last()).toContainText(
    "approved",
  );
  await page.getByRole("tab", { name: "Proof" }).click();
  await expect(page.getByTestId("live-view")).toBeVisible();
  await expect(page.getByTestId("live-view")).toContainText(
    "Waiting for the browser",
  );
  await expect(page.getByTestId("live-view").locator("button")).toHaveCount(0);
  await expect(page.getByTestId("live-view").locator("input")).toHaveCount(0);
  await expect(page.getByTestId("live-frame")).toHaveCount(0);

  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "application-live-1280-light.png"),
  });

  // 10. Needs you and Health show the engine's real data: the seeded captcha card, and the recovered card the
  //     development-build guard parked instead of submitting it to a real ATS host.
  await page.goto("/needs-you");

  const captchaCard = page
    .getByTestId("needs-you-item")
    .filter({ hasText: "Fixture Co" });

  await expect(captchaCard).toContainText("Captcha to solve");

  await expect(
    page.getByTestId("needs-you-item").filter({ hasText: "Demo Works" }),
  ).toContainText("Form could not be read");

  await page.setViewportSize({ height: 844, width: 390 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "needs-you-390-light.png"),
  });

  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto("/health");
  await expect(page.getByText("OK", { exact: true })).toBeVisible();
  await expect(page.getByText("0.1.0", { exact: true })).toBeVisible();
  await page.getByTestId("make-diagnostics").click();
  await expect(page.getByRole("status")).toContainText("is ready");
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "health-1280-light.png"),
  });

  // 11. Remember answers the same question on the next card the engine prepares (§8 step 4).
  runSeedScript([
    "prepare",
    "--db",
    seed.dbPath,
    "--key",
    seed.key,
    "--slug",
    "northwindlabs",
  ]);
  await page.goto("/review");
  await expect(page.getByTestId("review-card")).toContainText("Northwind Labs");
  await page
    .getByTestId("review-card")
    .locator("summary", { hasText: "Everything else" })
    .click();
  await expect(
    page.getByTestId("review-card").getByText("Vitest, because it is fast."),
  ).toBeVisible();
  await expect(page.getByTestId("approve")).toBeEnabled();
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "review-remembered-1280-light.png"),
  });

  // 12. Nothing is submitted: no state past approved, no dossier, no server quota claim, no ATS call.
  const applications = await api(
    "/api/v1/applications",
    ApplicationSummarySchema.array(),
  );

  const states = new Set(applications.map((application) => application.state));

  const allowed = new Set([
    "ready",
    "approved",
    "rejected",
    "needs_you",
    "queued",
  ]);

  for (const state of states) {
    expect(allowed.has(state)).toBe(true);
  }

  const details = await Promise.all(
    applications.map(
      async (application) =>
        await api(
          `/api/v1/applications/${application.id}`,
          ApplicationDetailSchema,
        ),
    ),
  );

  for (const detail of details) {
    expect(detail.submittedAt).toBeNull();
    expect(
      detail.documents.some((document) => document.kind === "dossier"),
    ).toBe(false);
  }

  expect(serverCalls.filter((call) => call.includes("quota"))).toEqual([]);
  expect(serverCalls).toEqual([]);

  for (const url of pageRequests) {
    expect(
      url.startsWith("http://127.0.0.1:") ||
        url.startsWith("data:") ||
        url.startsWith("blob:"),
    ).toBe(true);
    expect(url).not.toContain("boards-api.greenhouse.io");
    expect(url).not.toContain("/v1/quota");
    expect(url).not.toContain("submit");
  }

  // 13. A restart mid-review keeps every state consistent, never retries a submit (§6), and the dev-build guard
  //     parks the approved card on the restart's first send tick instead of opening its real ATS host.
  const beforeRestart = applications.map((application) => ({
    id: application.id,
    state: application.state,
  }));

  await runningEngine().stop();
  engine = await startEngine({
    dbPath: seed.dbPath,
    key: new Uint8Array(Buffer.from(seed.key, "base64")),
    port: 0,
  });

  await expect
    .poll(
      async () =>
        (
          await api(
            `/api/v1/applications/${example.applicationId}`,
            ApplicationDetailSchema,
          )
        ).state,
    )
    .toBe("needs_you");

  const afterRestart = await api(
    "/api/v1/applications",
    ApplicationSummarySchema.array(),
  );

  for (const row of beforeRestart) {
    // The approved card is the one the restart's send tick picks up; every other row must come back unchanged.
    if (row.id === example.applicationId) {
      continue;
    }

    const now = afterRestart.find((application) => application.id === row.id);

    expect(now?.state).toBe(row.state);
  }

  // The recovered card keeps its full history: the §6 recovery and the guard's refusal, with nothing sent.
  const recovered = await api(
    `/api/v1/applications/${seed.fillingId}`,
    ApplicationDetailSchema,
  );

  expect(recovered.state).toBe("needs_you");
  expect(recovered.timeline.map((event) => event.summary)).toEqual(
    expect.arrayContaining([
      "recovered filling -> queued",
      "submission blocked: a development build may only submit to fixture hosts",
    ]),
  );

  // A restart never loses the approval the user gave: the hash is still the one the card approved, and no
  // dossier exists because nothing was sent.
  const parkedAfterRestart = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(parkedAfterRestart.state).toBe("needs_you");
  expect(parkedAfterRestart.approvedHash).toBe(hashAnswers(approved.answers));
  expect(parkedAfterRestart.submittedAt).toBeNull();
  expect(
    parkedAfterRestart.documents.some(
      (document) => document.kind === "dossier",
    ),
  ).toBe(false);
});
