import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  ApplicationAnswer,
  ApplicationDetail,
  ApplicationState,
  ApplicationSummary,
  DashboardResponse,
  DiagnosticsResponse,
  FactsResponseSchema,
  HealthResponse,
  MeResponse,
  OnboardingProgress,
  SearchProfilesSchema,
} from "@overture/shared";
import { z } from "zod";

import { hashAnswers } from "../../engine/src/core/answers-hash.ts";
import { ONBOARDED_PROGRESS, SIGNED_IN_ME } from "./shell-gate.ts";

/**
 * Review, the Tracker, Ready and Health in a real browser (`docs/SPEC.md` §9, §15, §17, §20), against the copied
 * Overture screens. The engine is answered by `page.route` fixtures holding in-memory state, so every edit, approve
 * and skip changes what the next request returns. Every name and value here is fake, and nothing is submitted
 * anywhere.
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
  rejectBodies: { id: string; reason: string | null }[];
  rememberedBank: string[];
  resolvedIds: string[];
  diagnosticsRequests: number;
  submits: string[];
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
 * The seed every test starts from: two ready cards (one with an empty required answer), one needs_you card with an
 * empty required answer, one submitted card and one rejected card.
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
          fieldId: "start",
          label: "Start date",
          value: "",
          source: "blank",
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
      row("app-five", "rejected", "Old Co", [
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
    diagnosticsRequests: 0,
    rejectBodies: [],
    rememberedBank: [],
    resolvedIds: [],
    submits: [],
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
 * Answers the engine routes the Review, Ready, Tracker and Health screens call, from the in-memory state.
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

  if (
    method !== "GET" &&
    pathname.startsWith("/api/v1/applications/") &&
    pathname.endsWith("/submit")
  ) {
    state.submits.push(pathname);
    await json(route, 500, { error: "a_fixture_never_submits" });

    return;
  }

  if (method === "GET" && pathname === "/api/v1/me") {
    await json(route, 200, SIGNED_IN_ME);

    return;
  }

  if (method === "GET" && pathname === "/api/v1/onboarding") {
    await json(route, 200, ONBOARDED_PROGRESS);

    return;
  }

  if (method === "GET" && pathname === "/api/v1/facts") {
    await json(route, 200, { facts: {} });

    return;
  }

  if (method === "GET" && pathname === "/api/v1/search-profiles") {
    await json(route, 200, { profiles: [] });

    return;
  }

  if (method === "GET" && pathname === "/api/v1/dashboard") {
    const points = [
      { day: "2026-11-30", confirmed: 0, sent: 0 },
      { day: "2026-12-01", confirmed: 0, sent: 1 },
    ];

    await json(route, 200, {
      now: iso,
      timeZone: "UTC",
      setup: { readyToSend: true, missing: [] },
      sending: { running: true, pauseReason: null },
      today: {
        sent: 1,
        confirmed: 0,
        ready: 2,
        needsYou: 1,
        inProgress: 0,
        dailyCap: 10,
        remaining: 9,
      },
      ranges: {
        "7D": { days: 7, points },
        "30D": { days: 30, points },
        "90D": { days: 90, points },
      },
    });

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
      const body = RejectBodySchema.parse(
        JSON.parse(request.postData() ?? "{}"),
      );

      state.rejectBodies.push({
        id: item.summary.id,
        reason: body.reason ?? null,
      });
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
      state.resolvedIds.push(target.summary.id);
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
  | ApplicationDetail
  | ApplicationSummary[]
  | DashboardResponse
  | DiagnosticsResponse
  | HealthResponse
  | MeResponse
  | OnboardingProgress
  | z.output<typeof FactsResponseSchema>
  | z.output<typeof SearchProfilesSchema>
  | Readonly<Record<string, string>>;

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

const ApproveBodySchema = z.object({ answersHash: z.string() });

const RejectBodySchema = z.object({ reason: z.string().optional() });

const AnswersBodySchema = z.object({
  answers: z.array(
    z.object({ fieldId: z.string(), value: z.string(), remember: z.boolean() }),
  ),
});

/**
 * Routes every engine call through the fixture and blocks the live sockets, which these screens do not need.
 * @param page The page under test.
 * @param state The engine state.
 */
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

test.describe("review, tracker, ready and health (#182)", () => {
  test("Review lists each blocked application and Save waits until every question has an answer", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);
    await page.goto("/review");

    await expect(page.getByRole("heading", { name: /Review/u })).toBeVisible();
    const card = page.getByRole("listitem").filter({ hasText: "Fixture Co" });
    await expect(card).toContainText("Fixture Co · Platform engineer");
    await expect(card).toContainText("1 question");
    await expect(card).toContainText("Next: Start date");

    await page
      .getByRole("button", { name: "Answer Fixture Co: Platform engineer" })
      .click();

    const drawer = page.getByRole("dialog", {
      name: "Answer review question: Fixture Co",
    });

    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("heading", { name: "Start date" }),
    ).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: "Save and continue" }),
    ).toBeDisabled();
    await expect(drawer).toContainText("Answer every question to save.");

    await drawer
      .getByRole("textbox", { name: "Start date" })
      .fill("2027-01-15");
    await expect(
      drawer.getByRole("button", { name: "Save and continue" }),
    ).toBeEnabled();

    await drawer.getByRole("button", { name: "Save and continue" }).click();

    await expect.poll(() => state.rememberedBank).toEqual(["start"]);
    await expect.poll(() => state.resolvedIds).toEqual(["app-three"]);

    // The answered card leaves Review, and no application was submitted anywhere.
    await expect(page.getByText("Nothing is waiting for you")).toBeVisible();
    expect(state.rows.every((item) => item.summary.submittedAt === null)).toBe(
      true,
    );
    expect(state.submits).toEqual([]);
  });

  test("Approve sends the exact answers hash it showed, and nothing is submitted", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);
    await page.goto("/ready");

    const exampleRow = page
      .getByRole("article")
      .filter({ hasText: "Example Labs" });

    await expect(exampleRow).toContainText("Platform engineer");
    await expect(exampleRow).toContainText("82% match");

    await exampleRow.getByRole("button", { name: "Approve" }).click();

    const dialog = page.getByRole("dialog", {
      name: "Approve application to Example Labs",
    });

    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      "This application will be queued for submission using your prepared answers and resume.",
    );
    await dialog.getByRole("button", { name: "Approve & schedule" }).click();

    await expect.poll(() => state.approveBodies.length).toBe(1);

    const [sent] = state.approveBodies;
    const [example] = state.rows;

    expect(sent?.id).toBe("app-one");
    expect(sent?.answersHash).toBe(hashAnswers(example?.answers ?? []));
    expect(example?.summary.state).toBe("approved");
    expect(example?.summary.submittedAt).toBeNull();
    expect(state.submits).toEqual([]);
  });

  test("skipping on Review rejects the card, which then sits in Closed on the Tracker", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);
    await page.goto("/review");

    await page
      .getByRole("button", { name: "Answer Fixture Co: Platform engineer" })
      .click();

    const drawer = page.getByRole("dialog", {
      name: "Answer review question: Fixture Co",
    });

    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Skip this application" }).click();

    await expect
      .poll(() => state.rejectBodies)
      .toEqual([{ id: "app-three", reason: "Skipped on the Review screen." }]);
    await expect
      .poll(
        () =>
          state.rows.find((item) => item.summary.id === "app-three")?.summary
            .state,
      )
      .toBe("rejected");

    await page.goto("/tracker");
    await page.getByRole("button", { name: "Show closed (2)" }).click();

    const closed = page.locator('[data-stage="closed"]');
    await expect(closed).toContainText("Fixture Co");
    await expect(closed).toContainText("Old Co");
    await expect(closed).toContainText("Not sent");
  });

  test("the Tracker lanes and Health render what the engine reports", async ({
    page,
  }) => {
    const state = seed();
    await mockEngine(page, state);

    await page.goto("/tracker");

    const queue = page.locator('[data-stage="queue"]');
    await expect(queue).toContainText("Queue");
    await expect(queue).toContainText("3");
    await expect(queue).toContainText("Example Labs");
    await expect(queue).toContainText("Ready to send");
    await expect(queue).toContainText("Fixture Co");
    await expect(queue).toContainText("Needs your answer");

    const applied = page.locator('[data-stage="applied"]');
    await expect(applied).toContainText("Demo Inc");
    await expect(applied).toContainText("Applied");

    await page.goto("/health");
    await expect(
      page.getByText("Working", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("0.1.0", { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Make diagnostics bundle" }).click();
    await expect(
      page.getByText("Bundle bundle-fixture-1 is ready."),
    ).toBeVisible();
    expect(state.diagnosticsRequests).toBe(1);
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
        await expect(
          page.getByText("Fixture Co · Platform engineer"),
        ).toBeVisible();
        await page.screenshot({
          path: join(SCREENSHOT_DIR, `review-${viewport.name}-${theme}.png`),
          fullPage: true,
        });
      });

      test(`tracker screenshot at ${viewport.name}px ${theme}`, async ({
        page,
      }) => {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await useTheme(page, theme);
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        await mockEngine(page, seed());
        await page.goto("/tracker");
        await expect(page.getByText("Example Labs").first()).toBeVisible();
        await page.screenshot({
          path: join(SCREENSHOT_DIR, `tracker-${viewport.name}-${theme}.png`),
          fullPage: true,
        });
      });
    }
  }
});
