import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  DashboardResponse,
  DashboardRange,
  MatchesResponse,
  MatchRow,
} from "@overture/shared";

/**
 * Home and Matches in a real browser (`docs/SPEC.md` §9, issue #203). The engine is answered by `page.route`
 * fixtures, so every number on screen is one of the fake values below. Companies, people and titles are invented,
 * and nothing is sent anywhere.
 */

const ENGINE = "http://127.0.0.1:4777";

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

/** The day the fixtures are built around, in the fixture zone. */
const TODAY = "2026-12-02";
const TIME_ZONE = "UTC";

const ME = {
  user: {
    id: "user-1",
    email: "reviewer@example.test",
    name: "Sample Reviewer",
  },
  plan: "trial",
  limits: {
    applications: 3,
    periodDays: null,
    dailyCap: 10,
    dailyLimitEditable: false,
  },
  usedToday: 3,
  usedPeriod: 3,
  aiBudgetLeftMicros: 0,
};

/**
 * A chart range of `days` days ending on `TODAY`, oldest first, with fake counts.
 * @param days How many days the range covers.
 * @returns The range.
 */
function rangeOf(days: number): DashboardRange {
  const end = Date.parse(`${TODAY}T00:00:00Z`);

  const points = Array.from({ length: days }, (_, index) => {
    const at = new Date(end - (days - 1 - index) * 86_400_000);

    const sent = (index * 3) % 7;

    return {
      day: at.toISOString().slice(0, 10),
      sent,
      confirmed: Math.max(0, sent - 1),
    };
  });

  return { days, points };
}

interface DashboardOptions {
  cap?: number | null;
  needsYou?: number;
  pauseReason?: "setup" | "daily_limit" | null;
  ready?: number;
  running?: boolean;
  sent?: number;
}

/**
 * The dashboard answer for one fixture state.
 * @param options What the sending card and the counts say.
 * @returns A fake dashboard.
 */
function dashboard(options: DashboardOptions = {}): DashboardResponse {
  const cap = options.cap === undefined ? 10 : options.cap;
  const sent = options.sent ?? 3;
  const pauseReason = options.pauseReason ?? null;

  return {
    now: "2026-12-02T09:30:00.000Z",
    timeZone: TIME_ZONE,
    setup: {
      readyToSend: pauseReason !== "setup",
      missing: pauseReason === "setup" ? ["gaps"] : [],
    },
    sending: {
      running: options.running ?? pauseReason === null,
      pauseReason,
    },
    today: {
      sent,
      confirmed: 2,
      ready: options.ready ?? 1,
      needsYou: options.needsYou ?? 0,
      inProgress: 1,
      dailyCap: cap,
      remaining: cap === null ? null : Math.max(0, cap - sent),
    },
    ranges: {
      "7D": rangeOf(7),
      "30D": rangeOf(30),
      "90D": rangeOf(90),
    },
  };
}

/** Three fake matches: one with a card and a breakdown, one scored without one, one still unscored. */
const ROWS: MatchRow[] = [
  {
    id: "job-1",
    applicationId: "app-1",
    company: "Example Labs",
    title: "Platform engineer",
    location: "Remote",
    workMode: "remote",
    postedAt: "2026-11-28T08:00:00.000Z",
    ats: "greenhouse",
    family: "greenhouse",
    score: 88,
    band: "strong",
    breakdown: { roleFit: 36, skills: 27, level: 16, logistics: 9 },
    state: "ready",
    stateChangedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    id: "job-2",
    applicationId: null,
    company: "Sample Works",
    title: "Backend engineer",
    location: "Ottawa",
    workMode: "hybrid",
    postedAt: null,
    ats: "greenhouse",
    family: "greenhouse",
    score: 74,
    band: "good",
    breakdown: { roleFit: 30, skills: 22, level: 14, logistics: 8 },
    state: "discovered",
    stateChangedAt: null,
  },
  {
    id: "job-3",
    applicationId: null,
    company: "Northwind Test",
    title: "Data engineer",
    location: null,
    workMode: null,
    postedAt: "2026-11-20T08:00:00.000Z",
    ats: "greenhouse",
    family: "greenhouse",
    score: null,
    band: null,
    breakdown: null,
    state: "discovered",
    stateChangedAt: null,
  },
];

/**
 * A matches answer for the given rows.
 * @param items The rows on this page.
 * @param total Every matching job.
 * @param nextCursor The cursor for the next page, or null.
 * @returns A fake matches answer.
 */
function matches(
  items: MatchRow[],
  total: number,
  nextCursor: string | null,
): MatchesResponse {
  return { items, nextCursor, sort: "score", total };
}

interface EngineState {
  dashboard: DashboardResponse;
  matches: MatchesResponse;
  /** The cursors the matches route was asked for, in order. */
  requestedCursors: (string | null)[];
}

/**
 * Answers one engine request from the fixture state.
 * @param route The intercepted request.
 * @param state The fixture state.
 */
async function handleEngine(route: Route, state: EngineState): Promise<void> {
  const request = route.request();
  const url = new URL(request.url());

  if (request.method() === "OPTIONS") {
    await route.fulfill({
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST, PUT, PATCH, OPTIONS",
      },
    });

    return;
  }

  let body:
    | DashboardResponse
    | MatchesResponse
    | typeof ME
    | never[]
    | { error: string } = {
    error: "not_in_home_fixture",
  };

  let status = 404;

  if (url.pathname === "/api/v1/me") {
    body = ME;
    status = 200;
  } else if (url.pathname === "/api/v1/dashboard") {
    body = state.dashboard;
    status = 200;
  } else if (url.pathname === "/api/v1/matches") {
    const cursor = url.searchParams.get("cursor");

    state.requestedCursors.push(cursor);
    body = state.matches;
    status = 200;
  } else if (url.pathname === "/api/v1/applications") {
    body = [];
    status = 200;
  }

  await route.fulfill({
    status,
    headers: {
      "access-control-allow-origin": "*",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/**
 * Routes every engine call through the fixture and blocks the live sockets, which Home and Matches do not need.
 * @param page The page under test.
 * @param state The fixture state.
 */
async function mockEngine(page: Page, state: EngineState): Promise<void> {
  await page.route(`${ENGINE}/**`, async (route) => {
    await handleEngine(route, state);
  });
  await page.routeWebSocket(/127\.0\.0\.1:4777/u, async (socket) => {
    await socket.close();
  });
}

/**
 * A fixture state that starts from the given dashboard and the three fake matches.
 * @param options The dashboard options.
 * @param list The matches answer to serve.
 * @returns A fresh fixture state.
 */
function stateWith(
  options: DashboardOptions = {},
  list: MatchesResponse = matches(ROWS, ROWS.length, null),
): EngineState {
  return { dashboard: dashboard(options), matches: list, requestedCursors: [] };
}

async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

test.describe("home and matches (#203)", () => {
  test("Home greets the person by first name and shows the sending card and New matches", async ({
    page,
  }) => {
    await mockEngine(page, stateWith());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/home");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /^Good (?:morning|afternoon|evening), Sample$/u,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Application sending", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await expect(page.getByText("3 of 10 sent today")).toBeVisible();

    const panel = page.getByTestId("home-matches");
    await expect(panel.getByText("New matches", { exact: true })).toBeVisible();
    await expect(panel.getByText("Platform engineer")).toBeVisible();
    await expect(panel.getByText("Example Labs · Remote")).toBeVisible();
    await expect(page.getByText("All caught up", { exact: true })).toHaveCount(
      0,
    );
  });

  test("All caught up shows only when nothing is ready and nothing needs an answer", async ({
    page,
  }) => {
    await mockEngine(page, stateWith({ ready: 0, needsYou: 0 }));
    await page.goto("/home");

    await expect(
      page.getByText("All caught up", { exact: true }),
    ).toBeVisible();
  });

  test("a waiting card keeps All caught up away", async ({ page }) => {
    await mockEngine(page, stateWith({ ready: 2, needsYou: 0 }));
    await page.goto("/home");

    await expect(page.getByTestId("home-control")).toBeVisible();
    await expect(page.getByText("All caught up", { exact: true })).toHaveCount(
      0,
    );
  });

  test("the sending card names the setup step it is waiting for, with no Pause control", async ({
    page,
  }) => {
    await mockEngine(
      page,
      stateWith({ pauseReason: "setup", running: false, cap: null }),
    );
    await page.goto("/home");

    await expect(page.getByText("Paused", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Finish setting up your profile and email forwarding to start sending applications.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /pause/iu })).toHaveCount(0);
  });

  test("the chart switches between 7D, 30D and 90D, and between line and bar", async ({
    page,
  }) => {
    await mockEngine(page, stateWith());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/home");

    const chart = page.getByTestId("home-chart");
    await expect(
      chart.getByRole("figure", { name: /last 7 days/iu }),
    ).toBeVisible();

    await chart.getByRole("button", { name: "30D", exact: true }).click();
    await expect(
      chart.getByRole("figure", { name: /last 30 days/iu }),
    ).toBeVisible();

    await chart.getByRole("button", { name: "Bar", exact: true }).click();
    await expect(chart.locator("svg rect")).toHaveCount(30);
  });

  test("Matches opens from the Applications group, sorts by employer and shows the breakdown", async ({
    page,
  }) => {
    await mockEngine(page, stateWith());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/home");

    const nav = page
      .locator("[data-shell-sidebar]")
      .getByRole("navigation", { name: "Main" });

    await nav.getByRole("link", { name: "Matches" }).click();
    await expect(page).toHaveURL(/\/matches$/u);
    await expect(
      page.getByRole("heading", { level: 1, name: "Matches" }),
    ).toBeVisible();

    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("Platform engineer");
    await expect(rows.last()).toContainText("Scoring…");
    await expect(
      page.getByText("Role fit", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: "View application for Platform engineer",
      }),
    ).toHaveAttribute("href", "/applications/app-1");

    await page.getByRole("button", { name: /^Employer/u }).click();
    await expect(rows.last()).toContainText("Sample Works");
  });

  test("Matches pages with the engine's cursor", async ({ page }) => {
    const state = stateWith({}, matches(ROWS.slice(0, 2), 3, "cursor-2"));
    await mockEngine(page, state);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/matches");

    await expect(page.locator("tbody tr")).toHaveCount(2);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("Page 2", { exact: true })).toBeVisible();
    expect(state.requestedCursors).toContain("cursor-2");

    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.getByText("Page 1", { exact: true })).toBeVisible();
  });

  test("an empty Matches list says so and offers the preferences", async ({
    page,
  }) => {
    await mockEngine(page, stateWith({}, matches([], 0, null)));
    await page.goto("/matches");

    await expect(page.getByText("No matches yet")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Set your roles and places" }),
    ).toHaveAttribute("href", "/settings#settings-preferences");
  });

  test("Home and Matches empty-state screenshots at 1280px light", async ({
    page,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await useTheme(page, "light");
    await mockEngine(
      page,
      stateWith({ ready: 0, needsYou: 0 }, matches([], 0, null)),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/home");
    await expect(
      page.getByText("All caught up", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "home-empty-1280-light.png"),
    });

    await page.goto("/matches");
    await expect(page.getByText("No matches yet")).toBeVisible();
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "matches-empty-1280-light.png"),
    });
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "390", width: 390, height: 844 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      test(`Home and Matches screenshots at ${viewport.name}px ${theme}`, async ({
        page,
      }) => {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await useTheme(page, theme);
        await mockEngine(page, stateWith());
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        await page.goto("/home");
        await expect(page.getByTestId("home-chart")).toBeVisible();
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, `home-${viewport.name}-${theme}.png`),
        });

        await page.goto("/matches");
        await expect(
          page.locator('[data-table-root][data-table-state="ready"]'),
        ).toBeVisible();
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, `matches-${viewport.name}-${theme}.png`),
        });
      });
    }
  }
});
