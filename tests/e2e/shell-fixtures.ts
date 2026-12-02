import type { Page, Route } from "@playwright/test";

import type { ApplicationSummary } from "@overture/shared";

/**
 * The loopback engine fixture the browser specs answer with `page.route` (issue #182). It is the smallest shell a
 * signed-in, fully onboarded person needs: `/api/v1/me`, the onboarding progress, empty facts and search profiles, the
 * dashboard numbers and the application list. Every name and value is fake.
 */

const ENGINE = "http://127.0.0.1:4777";

/** What the fixture reports about the signed-in account. */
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
  usedToday: 1,
  usedPeriod: 1,
  aiBudgetLeftMicros: 0,
};

const RANGE = {
  applicationsSent: 4,
  chart: { labels: [], per: "day", points: [] },
  interviewsBooked: 0,
  replies: 1,
  sentDelta: 0,
};

/** A valid `GET /api/v1/dashboard` answer with nothing in any list. */
const HOME = {
  activity: { failed: [], sent: [] },
  applicationsLeft: 2,
  checkInDue: 0,
  checkIns: [],
  dailyCap: 10,
  endingGrant: null,
  inProgress: { items: [], total: 0 },
  newMatches: { items: [], total: 0 },
  nextSendAt: null,
  now: 1_767_225_600_000,
  pauseReason: null,
  planApplications: 3,
  planKind: "trial",
  queue: { position: null, sendAt: null },
  queued: 0,
  ready: { approved: 0, companies: [], ready: 0 },
  ranges: { "7D": RANGE, "30D": RANGE, "90D": RANGE },
  recentInbox: [],
  remainingToday: 9,
  reviews: { applications: 0, list: [], total: 0 },
  running: true,
  sentToday: 1,
  strengthen: null,
  timeZone: "America/Toronto",
  trialUsed: false,
};

/** The onboarding progress of a person who finished setup: the shell never redirects them back to it. */
const ONBOARDED = {
  gapsDone: true,
  planChosen: true,
  preferencesSaved: true,
  resumeUploaded: true,
  signedIn: true,
  started: true,
};

/** A JSON body this fixture answers with: one of the shapes defined above, or a typed 404. */
type FixtureBody =
  | typeof HOME
  | typeof ME
  | typeof ONBOARDED
  | ApplicationSummary[]
  | { entries: never[]; facts: Record<string, never> }
  | { profiles: never[] }
  | { error: string; pathname: string };

/**
 * Sends a JSON answer with the CORS headers the loopback origin needs.
 * @param route The intercepted request.
 * @param status The HTTP status.
 * @param payload The JSON body.
 * @returns Nothing.
 */
async function json(
  route: Route,
  status: number,
  payload: FixtureBody,
): Promise<void> {
  await route.fulfill({
    status,
    headers: {
      "access-control-allow-origin": "*",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

/**
 * Answers the shell's engine reads so a signed-in, onboarded workspace renders.
 * @param page The page under test.
 * @param options The application list and an optional handler for any other path.
 * @param options.applications What `/api/v1/applications` returns.
 * @param options.extra A handler for paths this fixture does not answer; return `true` when it answered.
 * @returns Nothing; the routes stay installed for the page.
 */
export async function mockShell(
  page: Page,
  options: {
    applications?: readonly ApplicationSummary[];
    extra?: (route: Route, pathname: string) => Promise<boolean>;
  } = {},
): Promise<void> {
  const applications = options.applications ?? [];

  await page.route(`${ENGINE}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());

    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization, content-type",
          "access-control-allow-methods":
            "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        },
      });

      return;
    }

    if (options.extra !== undefined && (await options.extra(route, pathname))) {
      return;
    }

    if (pathname === "/api/v1/me") {
      await json(route, 200, ME);

      return;
    }

    if (pathname === "/api/v1/onboarding") {
      await json(route, 200, ONBOARDED);

      return;
    }

    if (pathname === "/api/v1/facts") {
      await json(route, 200, { entries: [], facts: {} });

      return;
    }

    if (pathname === "/api/v1/search-profiles") {
      await json(route, 200, { profiles: [] });

      return;
    }

    if (pathname === "/api/v1/dashboard") {
      await json(route, 200, HOME);

      return;
    }

    if (pathname === "/api/v1/applications") {
      await json(route, 200, [...applications]);

      return;
    }

    await json(route, 404, { error: "not_in_fixture", pathname });
  });
  await page.routeWebSocket(/127\.0\.0\.1:4777/u, async (socket) => {
    await socket.close();
  });
}
