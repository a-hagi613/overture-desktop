import { describe, expect, test } from "bun:test";

import type { DashboardResponse, MeResponse } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchHome,
  homeRangeOf,
  homeResponseOf,
  pauseReasonOf,
} from "./home-api.ts";

const weekMe: MeResponse = {
  aiBudgetLeftMicros: 1000,
  limits: {
    applications: 50,
    dailyCap: 10,
    dailyLimitEditable: true,
    periodDays: 7,
  },
  plan: "week",
  usedPeriod: 12,
  usedToday: 2,
  user: { email: "jamie@example.test", id: "usr_1", name: "Jamie Doe" },
};

const ownerMe: MeResponse = {
  ...weekMe,
  limits: {
    applications: null,
    dailyCap: null,
    dailyLimitEditable: true,
    periodDays: null,
  },
  plan: "owner",
};

const dashboard: DashboardResponse = {
  now: "2026-12-02T12:00:00.000Z",
  ranges: {
    "7D": {
      days: 7,
      points: [
        { confirmed: 1, day: "2026-11-30", sent: 2 },
        { confirmed: 0, day: "2026-12-01", sent: 3 },
      ],
    },
    "30D": { days: 30, points: [] },
    "90D": { days: 90, points: [] },
  },
  sending: { pauseReason: null, running: true },
  setup: { missing: [], readyToSend: true },
  timeZone: "UTC",
  today: {
    confirmed: 1,
    dailyCap: 10,
    inProgress: 2,
    needsYou: 3,
    ready: 4,
    remaining: 8,
    sent: 2,
  },
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(
  answer: DashboardResponse,
  calls: string[] = [],
  me: MeResponse | null = weekMe,
) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      const url = urlOf(input);

      calls.push(url);

      await Promise.resolve();

      if (!url.endsWith("/api/v1/me")) {
        return Response.json(answer);
      }

      return me === null
        ? Response.json(
            { error: { code: "server_unreachable" } },
            { status: 503 },
          )
        : Response.json(me);
    },
  });
}

describe("home-api", () => {
  test("maps the dashboard to Home and keeps unavailable rows empty", () => {
    const home = homeResponseOf(dashboard);

    expect(home.running).toBe(true);
    expect(home.pauseReason).toBeNull();
    expect(home.ready.ready).toBe(4);
    expect(home.reviews.total).toBe(3);
    expect(home.inProgress.total).toBe(2);
    expect(home.sentToday).toBe(2);
    expect(home.dailyCap).toBe(10);
    expect(home.remainingToday).toBe(8);
    expect(home.recentInbox).toEqual([]);
    expect(home.checkIns).toEqual([]);
    expect(home.planState).toBe("unavailable");
    expect(home.timeZone).toBe("UTC");
  });

  test("sums a range's sent points and keeps the local day", () => {
    const range = homeRangeOf({
      days: 7,
      points: [{ confirmed: 1, day: "2026-11-30", sent: 2 }],
    });

    expect(range.applicationsSent).toBe(2);
    expect(range.chart.points[0]?.count).toBe(2);
    expect(range.chart.points[0]?.at).toBe(Date.parse("2026-11-30T12:00:00"));
    expect(range.interviewsBooked).toBe(0);
    expect(range.replies).toBe(0);
  });

  test("maps engine pause reasons to Overture's words", () => {
    expect(pauseReasonOf(false, "setup")).toBe("onboarding");
    expect(pauseReasonOf(false, "daily_limit")).toBe("suspended");
    expect(pauseReasonOf(false, null)).toBe("user");
    expect(pauseReasonOf(true, null)).toBeNull();
  });

  test("a paid plan reports its real allowance and what is left", async () => {
    const home = await fetchHome(clientAnswering(dashboard));

    expect(home.planState).toBe("counted");
    expect(home.planKind).toBe("week");
    expect(home.planApplications).toBe(50);
    expect(home.applicationsLeft).toBe(38);
    expect(home.trialUsed).toBe(false);
  });

  test("a spent trial is reported as used, so Home offers the trial's own card", async () => {
    const trialMe: MeResponse = {
      ...weekMe,
      limits: { ...weekMe.limits, applications: 3, periodDays: null },
      plan: "trial",
      usedPeriod: 3,
    };

    const home = await fetchHome(clientAnswering(dashboard, [], trialMe));

    expect(home.applicationsLeft).toBe(0);
    expect(home.trialUsed).toBe(true);
  });

  test("the owner plan is reported as owner, not as an empty free plan", async () => {
    const home = await fetchHome(clientAnswering(dashboard, [], ownerMe));

    expect(home.planState).toBe("owner");
    expect(home.planKind).toBe("none");
    expect(home.planApplications).toBe(0);
  });

  test("a plan that cannot be loaded is unavailable and Home still loads", async () => {
    const home = await fetchHome(clientAnswering(dashboard, [], null));

    expect(home.planState).toBe("unavailable");
    expect(home.sentToday).toBe(2);
    expect(home.planApplications).toBe(0);
  });

  test("fetches the dashboard from the engine", async () => {
    const calls: string[] = [];

    const client = clientAnswering(
      {
        now: dashboard.now,
        ranges: dashboard.ranges,
        sending: dashboard.sending,
        setup: dashboard.setup,
        timeZone: dashboard.timeZone,
        today: dashboard.today,
      },
      calls,
    );

    const home = await fetchHome(client);

    expect(calls.map((url) => new URL(url).pathname).toSorted()).toEqual([
      "/api/v1/dashboard",
      "/api/v1/me",
    ]);
    expect(home.sentToday).toBe(2);
  });
});
