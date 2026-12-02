import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  ApplicationAnswer,
  ApplicationDetail,
  DiagnosticsResponse,
  ApplicationState,
  ApplicationSummary,
} from "@overture/shared";
import { z } from "zod";

import { hashAnswers } from "../../engine/src/core/answers-hash.ts";

/**
 * Review, board, Needs you and Health in a real browser (`docs/SPEC.md` §9, §15, §17, §20). The engine is answered by
 * `page.route` fixtures holding in-memory state, so every edit, approve and reject changes what the next request
 * returns. Every name and value here is fake, and nothing is submitted anywhere.
 */

const ENGINE = "http://127.0.0.1:4777";

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

type ReviewAnswerRow = ApplicationAnswer & { required: boolean };

interface Row {
  summary: ApplicationSummary;
  answers: ReviewAnswerRow[];
  documents: { kind: "cover_letter" | "why_us" | "dossier"; body: string }[];
  approvedHash: string | null;
}

interface EngineState {
  rows: Row[];
  approveBodies: { id: string; answersHash: string }[];
  rememberedBank: string[];
  diagnosticsRequests: number;
}

const iso = "2026-12-01T10:00:00.000Z";

/**
 * A row for the fixtures.
 * @param id The application id.
 * @param state Its state.
 * @param company The company name.
 * @param answers Its answers, with the required flag.
 * @returns One fake application.
 */
function row(
  id: string,
  state: ApplicationState,
  company: string,
  answers: ReviewAnswerRow[],
): Row {
  return {
    summary: {
      id,
      jobId: `job-${id}`,
      company,
      title: "Platform engineer",
      place: "Remote",
      ats: "greenhouse",
      state,
      score: 82,
      needsYouReason: state === "needs_you" ? "captcha" : null,
      stateChangedAt: iso,
      submittedAt: null,
    },
    answers,
    documents: [
      {
        kind: "cover_letter",
        body: "I have run deployment pipelines for four teams.",
      },
    ],
    approvedHash: null,
  };
}

/**
 * The seed every test starts from: two ready cards (one with an empty required answer), one needs_you card and one
 * submitted card.
 * @returns A fresh engine state.
 */
function seed(): EngineState {
  return {
    rows: [
      row("app-one", "ready", "Example Labs", [
        {
          fieldId: "auth",
          label: "Work authorization in the US",
          value: "Yes",
          source: "fact",
          flagged: false,
          required: true,
        },
        {
          fieldId: "start",
          label: "Start date",
          value: "",
          source: "blank",
          flagged: false,
          required: true,
        },
        {
          fieldId: "hear",
          label: "How did you hear about us",
          value: "Job board",
          source: "guess",
          flagged: true,
          required: false,
        },
      ]),
      row("app-two", "ready", "Sample Works", [
        {
          fieldId: "auth",
          label: "Work authorization in the US",
          value: "Yes",
          source: "fact",
          flagged: false,
          required: true,
        },
      ]),
      row("app-three", "needs_you", "Fixture Co", [
        {
          fieldId: "auth",
          label: "Work authorization in the US",
          value: "Yes",
          source: "fact",
          flagged: false,
          required: true,
        },
      ]),
      row("app-four", "submitted", "Demo Inc", [
        {
          fieldId: "auth",
          label: "Work authorization in the US",
          value: "Yes",
          source: "fact",
          flagged: false,
          required: true,
        },
      ]),
    ],
    approveBodies: [],
    rememberedBank: [],
    diagnosticsRequests: 0,
  };
}

/**
 * Turns a row into the detail shape the engine returns, including the answers hash the engine computes.
 * @param item The stored row.
 * @returns The detail.
 */
function detailOf(
  item: Row,
): ApplicationDetail & { answers: ReviewAnswerRow[] } {
  const answers = item.answers.map((answer) => ({ ...answer }));

  return {
    ...item.summary,
    applyUrl: "https://boards.example.test/job/1",
    approvedHash: item.approvedHash,
    answers,
    documents: item.documents,
    timeline: [
      {
        id: "ev-1",
        at: iso,
        kind: "application.created",
        summary: "Prepared for review",
      },
    ],
  };
}

/**
 * Answers the engine routes the review and board screens call, from the in-memory state.
 * @param route The intercepted request.
 * @param state The engine state the test mutates.
 * @returns Nothing; the route is fulfilled.
 */
async function handleEngine(route: Route, state: EngineState): Promise<void> {
  const request = route.request();
  const url = new URL(request.url());
  const { pathname } = url;
  const method = request.method();

  if (method === "OPTIONS") {
    await route.fulfill({ status: 204, headers: cors() });

    return;
  }

  if (method === "GET" && pathname === "/api/v1/health") {
    await json(route, 200, {
      ok: true,
      version: "0.1.0",
      uptimeSeconds: 3600,
      database: "ok",
      browser: "ready",
      lastFreehirePollAt: iso,
    });

    return;
  }

  if (method === "GET" && pathname === "/api/v1/applications") {
    const wanted = url.searchParams.get("state");

    const list = state.rows
      .map((item) => item.summary)
      .filter((summary) => wanted === null || summary.state === wanted);

    await json(route, 200, list);

    return;
  }

  const match =
    /^\/api\/v1\/applications\/(?<id>[^/]+)(?<action>\/[a-z]+)?$/u.exec(
      pathname,
    );

  const id = match?.groups?.id;

  const item =
    id === undefined ? undefined : state.rows.find((r) => r.summary.id === id);

  if (match !== null && item !== undefined) {
    const action = match.groups?.action ?? "";

    if (method === "GET" && action === "") {
      await json(route, 200, detailOf(item));

      return;
    }

    if (method === "POST" && action === "/approve") {
      const body = ApproveBodySchema.parse(
        JSON.parse(request.postData() ?? "{}"),
      );

      state.approveBodies.push({
        id: item.summary.id,
        answersHash: body.answersHash,
      });
      const expected = hashAnswers(item.answers);

      if (body.answersHash !== expected) {
        await json(route, 409, { error: "stale_hash" });

        return;
      }

      item.summary.state = "approved";
      item.approvedHash = expected;
      await json(route, 200, detailOf(item));

      return;
    }

    if (method === "POST" && action === "/reject") {
      item.summary.state = "rejected";
      await json(route, 200, detailOf(item));

      return;
    }

    if (method === "PATCH" && action === "/answers") {
      const body = AnswersBodySchema.parse(
        JSON.parse(request.postData() ?? "{}"),
      );

      for (const edit of body.answers) {
        const target = item.answers.find(
          (answer) => answer.fieldId === edit.fieldId,
        );

        if (target !== undefined) {
          target.value = edit.value;
          target.source = "user";
        }

        if (edit.remember) {
          state.rememberedBank.push(edit.fieldId);
        }
      }

      await json(route, 200, detailOf(item));

      return;
    }
  }

  if (method === "POST" && pathname.startsWith("/api/v1/needs-you/")) {
    const resolvedId = pathname.split("/").at(4) ?? "";
    const target = state.rows.find((r) => r.summary.id === resolvedId);

    if (target !== undefined) {
      target.summary.state = "ready";
      target.summary.needsYouReason = null;
    }

    await json(route, 200, target === undefined ? {} : detailOf(target));

    return;
  }

  if (method === "POST" && pathname === "/api/v1/diagnostics") {
    state.diagnosticsRequests += 1;
    await json(route, 200, {
      bundleId: "bundle-fixture-1",
      createdAt: iso,
      engine: {
        version: "0.1.0",
        timeZone: "UTC",
        health: {
          jobsFound: 3,
          jobsDropped: 0,
          dropsByReason: {},
          captchasByAts: {},
          startedAt: iso,
          lastFreehirePollAt: null,
        },
        browser: "ready",
      },
      settings: {
        dailyLimitEnabled: true,
        dailyLimit: 5,
        keepAwake: false,
        timeZone: "UTC",
      },
      applications: [],
      removed: [],
      pseudonyms: [],
      attachments: [],
      logSample: [],
    });

    return;
  }

  await json(route, 404, { error: "not_in_fixture" });
}

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, OPTIONS",
} as const;

function cors() {
  return CORS_HEADERS;
}

type JsonPayload =
  | ApplicationSummary[]
  | ApplicationDetail
  | DiagnosticsResponse
  | Readonly<Record<string, string | number | boolean | null>>;

async function json(
  route: Route,
  status: number,
  body: JsonPayload,
): Promise<void> {
  await route.fulfill({
    status,
    headers: { ...cors(), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Routes every engine call through the fixture and blocks the live sockets, which the review flow does not need.
 * @param page The page under test.
 * @param state The engine state.
 */
const ApproveBodySchema = z.object({ answersHash: z.string() });

const AnswersBodySchema = z.object({
  answers: z.array(
    z.object({ fieldId: z.string(), value: z.string(), remember: z.boolean() }),
  ),
});

async function mockEngine(page: Page, state: EngineState): Promise<void> {
  await page.route(`${ENGINE}/**`, async (route) => {
    await handleEngine(route, state);
  });
  await page.routeWebSocket(/127\.0\.0\.1:4777/u, async (socket) => {
    await socket.close();
  });
}

async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

test.describe("review and board (P7)", () => {
  test("the Fill-every-required-answer hint sits directly after Approve", async ({
    page,
  }) => {
    await mockEngine(page, seed());
    await page.goto("/review");

    const approve = page.getByTestId("approve");
    await expect(approve).toBeDisabled();
    const hint = approve.locator("xpath=following-sibling::p[1]");
    await expect(hint).toHaveText("Fill every required answer to approve.");
  });

  test("Approve stays disabled while a required answer is empty, then edit, remember and approve with the hash", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);
    await page.goto("/review");

    const approve = page.getByTestId("approve");
    await expect(approve).toBeDisabled();
    await expect(
      page.getByText("Fill every required answer to approve."),
    ).toBeVisible();

    // The engine stores an unanswered required field as a `blank` row; the card shows it empty and highlighted.
    await expect(page.getByTestId("review-card")).toContainText("Start date");
    await expect(page.getByTestId("review-card")).toContainText(
      "Required and empty",
    );

    await page.getByTestId("edit").click();
    await page.getByLabel("Start date").fill("2027-01-15");
    await page
      .locator("div.space-y-1", { has: page.locator("#edit-start") })
      .getByRole("checkbox")
      .check();
    await page.getByTestId("save-edits").click();

    await expect(page.getByTestId("approve")).toBeEnabled();
    expect(state.rememberedBank).toEqual(["start"]);

    await page.getByTestId("approve").click();

    await expect.poll(() => state.approveBodies.length).toBe(1);
    const [sent] = state.approveBodies;
    const expectedHash = hashAnswers(state.rows[0]?.answers ?? []);
    expect(sent?.id).toBe("app-one");
    expect(sent?.answersHash).toBe(expectedHash);
    await expect(page.getByText("Sample Works")).toBeVisible();
  });

  test("the keyboard rejects a card, which moves it to Rejected / Closed on the board", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);
    await page.goto("/review");

    await expect(page.getByTestId("review-card")).toContainText("Example Labs");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("review-card")).toContainText("Sample Works");
    await page.keyboard.press("r");

    // Reject asks for an optional reason first (`docs/SPEC.md` §9); a person confirms it, empty is fine.
    await expect(page.getByTestId("reject-form")).toBeVisible();
    await page.getByTestId("confirm-reject").click();

    await expect
      .poll(
        () => state.rows.find((r) => r.summary.id === "app-two")?.summary.state,
      )
      .toBe("rejected");

    // Closed applications sit behind "Show closed" (Overture's Tracker), so the lane is hidden until asked for.
    await page.goto("/board");
    await expect(page.getByTestId("tracker-lane-closed")).toHaveCount(0);
    await page.getByRole("button", { name: "Show closed (1)" }).click();
    const closed = page.getByTestId("tracker-lane-closed");
    await expect(closed).toContainText("Closed");
    await expect(closed).toContainText("Sample Works");
  });

  test("the board, Needs you and Health render what the engine reports", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);

    await page.goto("/board");
    const queue = page.getByTestId("tracker-lane-queue");
    await expect(queue).toContainText("Example Labs");
    await expect(queue).toContainText("Sample Works");
    await expect(queue).toContainText("Ready to send");
    await expect(queue).toContainText("Fixture Co");
    await expect(queue).toContainText("Needs you");
    await expect(page.getByTestId("tracker-lane-applied")).toContainText(
      "Demo Inc",
    );

    await page.goto("/needs-you");
    await expect(page.getByTestId("needs-you-item")).toContainText(
      "Captcha to solve",
    );
    await expect(page.getByTestId("needs-you-item")).toContainText(
      "Fixture Co",
    );

    await page.goto("/health");
    await expect(page.getByText("OK", { exact: true })).toBeVisible();
    await page.getByTestId("make-diagnostics").click();
    await expect(page.getByRole("status")).toContainText("bundle-fixture-1");
    expect(state.diagnosticsRequests).toBe(1);
  });

  test("a card opens its sheet, Escape closes it, and the list view filters by lane", async ({
    page,
  }) => {
    await mockEngine(page, seed());
    await page.goto("/board");

    await page.locator('button[data-card="app-three"]').click();
    const sheet = page.getByRole("dialog", { name: "Application detail" });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/application=app-three/u);
    await expect(
      sheet.getByRole("heading", { name: "Platform engineer" }),
    ).toBeVisible();
    await expect(sheet.getByRole("tab", { name: "Answers" })).toBeVisible();
    await expect(sheet.getByRole("tab", { name: "Proof" })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page).not.toHaveURL(/application=/u);

    await page
      .getByRole("group", { name: "Application views" })
      .getByRole("button", { name: "List" })
      .click();

    const rows = page
      .getByRole("list", { name: "Applications list" })
      .locator("li");

    await expect(rows).toHaveCount(4);

    await page
      .getByRole("group", { name: "Stages" })
      .getByRole("button", { name: /^Applied/u })
      .click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Demo Inc");
  });

  test("the deep link /applications/:id opens the sheet on the board, with only the tabs that have data", async ({
    page,
  }) => {
    await mockEngine(page, seed());
    await page.goto("/applications/app-one");

    await expect(page).toHaveURL(/\/board\?application=app-one/u);
    const sheet = page.getByRole("dialog", { name: "Application detail" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("tab", { name: "Timeline" })).toBeVisible();
    await expect(sheet.getByRole("tab", { name: "Answers" })).toBeVisible();
    await expect(
      sheet.getByRole("tab", { name: "Cover letter" }),
    ).toBeVisible();
    await expect(sheet.getByRole("tab", { name: "Proof" })).toHaveCount(0);
    await expect(
      sheet.getByRole("link", { name: "Review and approve" }),
    ).toBeVisible();
  });

  for (const viewport of [
    { name: "390", width: 390, height: 844 },
    { name: "1280", width: 1280, height: 900 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      test(`review screenshot at ${viewport.name}px ${theme}`, async ({
        page,
      }) => {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await useTheme(page, theme);
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        await mockEngine(page, seed());
        await page.goto("/review");
        await expect(page.getByTestId("review-card")).toBeVisible();
        await page.screenshot({
          path: join(SCREENSHOT_DIR, `review-${viewport.name}-${theme}.png`),
          fullPage: true,
        });
      });

      test(`board screenshot at ${viewport.name}px ${theme}`, async ({
        page,
      }) => {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await useTheme(page, theme);
        // The Tracker is compared at the viewport Overture's reference uses (1280x800, 390x844), not full page.
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.width === 1280 ? 800 : 844,
        });
        await mockEngine(page, seed());
        await page.goto("/board");

        if (viewport.width === 390) {
          await page
            .getByRole("group", { name: "Application views" })
            .getByRole("button", { name: "Board" })
            .click();
        }

        // Phone width opens on the Applied tab, as Overture does; desktop shows every lane.
        await expect(
          page.getByTestId(
            viewport.width === 390
              ? "tracker-lane-applied"
              : "tracker-lane-queue",
          ),
        ).toBeVisible();
        await page.screenshot({
          path: join(SCREENSHOT_DIR, `board-${viewport.name}-${theme}.png`),
        });
      });
    }
  }
});
