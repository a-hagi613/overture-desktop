import { describe, expect, test } from "bun:test";

import type { DashboardResponse } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchHome,
  homeRangeOf,
  homeResponseOf,
  pauseReasonOf,
} from "./home-api.ts";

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

function clientAnswering(answer: DashboardResponse, calls: string[] = []) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      calls.push(urlOf(input));

      await Promise.resolve();

      return Response.json(answer);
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
    expect(home.planKind).toBe("none");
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

    expect(calls.map((url) => new URL(url).pathname)).toEqual([
      "/api/v1/dashboard",
    ]);
    expect(home.sentToday).toBe(2);
  });
});
