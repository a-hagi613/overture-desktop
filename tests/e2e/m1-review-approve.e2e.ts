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
import { mockShellGate } from "./shell-gate.ts";

/**
 * The M1 slice in a real browser against a real engine (`docs/SPEC.md` §6, §8, §9, §21, checkpoint M1), walking the
 * copied Overture screens: the Ready approval queue (read, edit one answer, approve, skip), the Tracker, the Live
 * view and Health, then restart recovery.
 *
 * The engine is seeded through the P4 prep seam with PII-free Greenhouse cards. Nothing is ever submitted: the one
 * card the scheduler picks up is parked by the development-build guard (§2 rule 8).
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

/**
 * Opens the app against the real engine. Only the shell's two gate reads ("who is signed in" and "is onboarding
 * done") are answered by fixtures: the engine, its database and every screen stay real.
 * @param page The page under test.
 */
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

  await mockShellGate(page);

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

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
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

  // 1. Ready is the approval queue: every prepared card, its honest match score, and whether anything was written
  //    for this role. The needs-you card is not approvable and is not here.
  await page.goto("/ready");

  await expect(
    page.getByRole("heading", { name: "Approval Queue" }),
  ).toBeVisible();

  const queue = page.getByRole("article");

  await expect(queue).toHaveCount(3);
  await expect(queue.filter({ hasText: "Example Labs" })).toContainText(
    "Staff Platform Engineer",
  );
  await expect(queue.filter({ hasText: "Example Labs" })).toContainText(
    "100% match",
  );
  await expect(queue.filter({ hasText: "Fabrikam Health" })).toContainText(
    "60% match",
  );
  await expect(queue.filter({ hasText: "Contoso Analytics" })).toContainText(
    "40% match",
  );
  await expect(queue.filter({ hasText: "Example Labs" })).toContainText(
    "Newly written",
  );
  await expect(queue.filter({ hasText: "Contoso Analytics" })).toContainText(
    "Saved answers only",
  );
  await expect(page.getByText("Fixture Co")).toHaveCount(0);

  // 2. The engine refuses an Approve that skips the blank required answer, even with the displayed hash (§2.1).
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

  const stillReady = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(stillReady.state).toBe("ready");
  expect(stillReady.submittedAt).toBeNull();

  // 3. Screenshots at both widths.
  await page.setViewportSize({ height: 900, width: 1280 });
  await setTheme(page, "light");
  await page.reload();
  await expect(queue).toHaveCount(3);
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "ready-1280-light.png"),
  });

  await page.setViewportSize({ height: 844, width: 390 });
  await page.reload();
  await expect(queue).toHaveCount(3);
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "ready-390-light.png"),
  });

  await page.setViewportSize({ height: 900, width: 1280 });
  await setTheme(page, "light");
  await page.reload();
  await expect(queue).toHaveCount(3);

  // 4. The card shows every answer it will send, the blank required question included, and the guessed ones are
  //    marked. Editing the blank answer saves it to the engine before anything is approved.
  const exampleRow = queue.filter({ hasText: "Example Labs" });

  await exampleRow
    .getByRole("button", { name: "Inspect Example Labs" })
    .click();

  const drawer = page.getByRole("dialog", {
    name: "Inspect prepared application",
  });

  await expect(drawer).toBeVisible();
  await expect(
    drawer.getByRole("heading", { name: "Staff Platform Engineer" }),
  ).toBeVisible();
  await expect(drawer).toContainText("Newly written");
  await expect(drawer).toContainText("First Name");
  await expect(drawer).toContainText("Jordan");

  const blankQuestion = "What is your favourite testing framework, and why?";

  // With a drafted cover letter the saved answers show four at first; open the rest to reach the blank question.
  const showMore = drawer.getByRole("button", { name: /Show more/u });

  if (await showMore.isVisible()) {
    await showMore.click();
  }

  await drawer
    .getByRole("button", { name: `Edit answer: ${blankQuestion}` })
    .click();
  await drawer
    .getByRole("textbox", { name: `Your answer to ${blankQuestion}` })
    .fill("Vitest, because it is fast.");
  await drawer.getByRole("button", { name: "Save" }).click();

  await expect(drawer).toContainText("Vitest, because it is fast.");

  const edited = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(
    edited.answers.find((answer) => answer.fieldId === "question_11")?.value,
  ).toBe("Vitest, because it is fast.");

  // 5. Approve, from the inspected card, after the confirmation says exactly what will happen. The stored hash is
  //    the hash of the answers on screen, and nothing has been sent.
  await drawer.getByRole("button", { name: "Approve", exact: true }).click();

  const confirm = page.getByRole("dialog", {
    name: "Approve application to Example Labs",
  });

  await expect(confirm).toContainText(
    "This application will be queued for submission using your prepared answers and resume.",
  );
  await confirm.getByRole("button", { name: "Approve & schedule" }).click();

  await expect
    .poll(
      async () =>
        (
          await api(
            `/api/v1/applications/${example.applicationId}`,
            ApplicationDetailSchema,
          )
        ).state,
      { timeout: 20_000 },
    )
    .toBe("approved");

  const approved = await api(
    `/api/v1/applications/${example.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(approved.approvedHash).toBe(hashAnswers(approved.answers));
  expect(approved.submittedAt).toBeNull();

  await expect(
    page.getByText("Scheduled to send to Example Labs."),
  ).toBeVisible();

  // The drawer stays open on the next card after an approval; reopen Ready fresh before acting on a row.
  await page.goto("/ready");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(
    page.getByRole("article").filter({ hasText: "Example Labs" }),
  ).toHaveCount(0);

  // 6. Skip rejects the card on the engine, with the reason the Ready screen names; it leaves the queue.
  const contosoRow = page
    .getByRole("article")
    .filter({ hasText: "Contoso Analytics" });

  await contosoRow.getByRole("button", { name: "Skip", exact: true }).click();

  await expect
    .poll(
      async () =>
        (
          await api(
            `/api/v1/applications/${contoso.applicationId}`,
            ApplicationDetailSchema,
          )
        ).state,
      { timeout: 20_000 },
    )
    .toBe("rejected");

  const rejected = await api(
    `/api/v1/applications/${contoso.applicationId}`,
    ApplicationDetailSchema,
  );

  expect(
    rejected.timeline.some((event) =>
      (event.summary ?? "").includes("Skipped on the Ready screen."),
    ),
  ).toBe(true);
  expect(rejected.submittedAt).toBeNull();

  // 7. The Tracker puts the approved card in Queue with the needs-you card, and the skipped card behind Closed.
  await page.goto("/tracker");

  const queueLane = page.locator('[data-stage="queue"]');

  await expect(queueLane).toContainText("Example Labs");
  await expect(queueLane).toContainText("Fabrikam Health");
  await expect(queueLane).toContainText("Ready to send");
  await expect(queueLane).toContainText("Fixture Co");
  await expect(queueLane).toContainText("Needs your answer");

  await page.getByRole("button", { name: /Show closed/u }).click();
  await expect(page.locator('[data-stage="closed"]')).toContainText(
    "Contoso Analytics",
  );

  await page.setViewportSize({ height: 900, width: 1000 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "tracker-1000-light.png"),
  });
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "tracker-1280-light.png"),
  });

  // 8. The Live view waits for the engine's first frame and does not offer typing or a clickable page until the
  //    person takes the wheel (§10.6).
  await page.goto(
    `/live?applicationId=${encodeURIComponent(example.applicationId)}`,
  );
  await expect(page.getByText("Waiting for the first frame…")).toBeVisible();
  await expect(page.getByTestId("live-frame")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Take over" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);

  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "live-waiting-1280-light.png"),
  });

  // 9. Health shows the engine's own answer and makes a redacted bundle.
  await page.goto("/health");
  await expect(
    page.getByText("Working", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("0.1.0", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Make diagnostics bundle" }).click();
  await expect(page.getByText(/^Bundle \S+ is ready\.$/u)).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: join(SCREENSHOT_DIR, "health-1280-light.png"),
  });

  // 10. Nothing is submitted: no state past approved, no dossier, no server quota claim, no real ATS call.
  const applications = await api(
    "/api/v1/applications",
    ApplicationSummarySchema.array(),
  );

  const states = new Set(applications.map((application) => application.state));

  const pastApproval = new Set([
    "filling",
    "verifying",
    "submitting",
    "submitted",
    "confirmed",
  ]);

  for (const state of states) {
    expect(pastApproval.has(state)).toBe(false);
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

  // 11. A restart mid-review keeps every state consistent, never retries a submit (§6), and the dev-build guard
  //     parks the approved card instead of opening its real ATS host.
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
      { timeout: 120_000, intervals: [500, 1000, 2000] },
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
