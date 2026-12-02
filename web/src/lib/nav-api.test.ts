import { describe, expect, test } from "bun:test";

import type { ApplicationSummary } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchNavCounts,
  isSidebarNavActive,
  navBadgeClass,
  navBadgeCount,
  navLabel,
  navTitleForPath,
} from "./nav-api.ts";

const summary: ApplicationSummary = {
  ats: "greenhouse",
  company: "Example Co",
  id: "app-1",
  jobId: "job-1",
  needsYouReason: null,
  place: null,
  score: null,
  state: "ready",
  stateChangedAt: "2026-12-01T00:00:00.000Z",
  submittedAt: null,
  title: "Engineer",
};

describe("nav-api", () => {
  test("counts Ready and Needs you applications", async () => {
    const client = createEngineClient({
      baseUrl: "http://engine.test",
      token: "test-token",
      fetch: async () => {
        await Promise.resolve();

        return Response.json([
          summary,
          { ...summary, id: "app-2", state: "needs_you" },
          { ...summary, id: "app-3", state: "needs_you" },
          { ...summary, id: "app-4", state: "submitted" },
        ]);
      },
    });

    const counts = await fetchNavCounts(client);

    expect(counts.ready).toBe(1);
    expect(counts.review).toBe(2);
    expect(counts.inboxUnread).toBe(0);
  });

  test("badges and labels follow Overture", () => {
    const counts = { inboxUnread: 0, ready: 2, review: 1 };

    expect(navBadgeCount(counts, "ready")).toBe(2);
    expect(navBadgeCount(counts, "matches")).toBe(0);
    expect(navBadgeClass("review")).toContain("bg-need-soft");
    expect(navLabel("ready", 2)).toBe("Ready, 2 to send");
    expect(navLabel("review", 1)).toBe("Review, 1 to answer");
    expect(navLabel("matches", 0)).toBe("Matches");
  });

  test("marks Tracker and Calendar exclusive", () => {
    expect(isSidebarNavActive("tracker", "/tracker", "")).toBe(true);
    expect(isSidebarNavActive("calendar", "/tracker", "?view=calendar")).toBe(
      true,
    );
    expect(isSidebarNavActive("tracker", "/tracker", "?view=calendar")).toBe(
      false,
    );
  });

  test("names pages for the slim header", () => {
    expect(navTitleForPath("/home")).toBe("Home");
    expect(navTitleForPath("/profile/billing")).toBe("Profile");
    expect(navTitleForPath("/tracker", "?view=calendar")).toBe("Calendar");
    expect(navTitleForPath("/elsewhere")).toBe("Overture");
  });
});
