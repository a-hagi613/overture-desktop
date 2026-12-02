/**
 * The app shell's navigation model (`docs/SPEC.md` §9; Overture's sidebar order and grouping, `DESIGN.md` §5).
 * Pure functions only: the sidebar and the collapsed rail both read this model, so a route or order change is one edit.
 */

import { describe, expect, test } from "bun:test";

import {
  applicationCounts,
  isNavActive,
  navTitleForPath,
  NAV_APPLICATIONS,
  NAV_ACCOUNT_EXTRAS,
  NAV_PROFILE,
  NAV_SETTINGS,
} from "../../web/src/lib/nav-model.ts";
import {
  readRailCollapsed,
  writeRailCollapsed,
} from "../../web/src/lib/rail-state.ts";

describe("app shell navigation", () => {
  test("the Applications group keeps Overture's order: Tracker, Ready, Review map to Board, Review and Needs you", () => {
    expect(NAV_APPLICATIONS.map((item) => item.label)).toEqual([
      "Tracker",
      "Ready",
      "Review",
    ]);
    expect(NAV_APPLICATIONS.map((item) => item.to)).toEqual([
      "/board",
      "/review",
      "/needs-you",
    ]);
  });

  test("the Profile group uses Overture's labels, in Overture's order, and points at the Profile pages", () => {
    expect(NAV_PROFILE.map((item) => item.label)).toEqual([
      "Resume & Cover Letter",
      "Job Preferences",
      "Saved answers",
    ]);
    expect(NAV_PROFILE.map((item) => item.to)).toEqual([
      "/profile/resume",
      "/profile/preferences",
      "/profile/answers",
    ]);
  });

  test("Health sits in the account menu and Settings is reached from Account settings; Matches, Inbox, Calendar and Onboarding are not in the sidebar", () => {
    expect(NAV_ACCOUNT_EXTRAS.map((item) => item.to)).toEqual(["/health"]);
    expect(NAV_SETTINGS.to).toBe("/profile/account");

    const everything = [
      ...NAV_APPLICATIONS,
      ...NAV_PROFILE,
      ...NAV_ACCOUNT_EXTRAS,
      NAV_SETTINGS,
    ].map((item) => item.to);

    for (const gone of ["/matches", "/inbox", "/calendar", "/onboarding"]) {
      expect(everything.some((to) => to.startsWith(gone))).toBe(false);
    }
  });

  test("applicationCounts counts ready cards and Needs you applications and ignores the rest", () => {
    const counts = applicationCounts([
      { state: "ready" },
      { state: "ready" },
      { state: "needs_you" },
      { state: "submitted" },
    ]);

    expect(counts).toEqual({ ready: 2, needsYou: 1 });
  });

  test("isNavActive matches a route by its path; a page with no hash matches its own path", () => {
    expect(isNavActive("/board", "/board", "")).toBe(true);
    expect(isNavActive("/board", "/review", "")).toBe(false);
    expect(isNavActive("/profile/answers", "/profile/answers", "")).toBe(true);
    expect(isNavActive("/profile/answers", "/profile/billing", "")).toBe(false);
    expect(isNavActive("/profile/account", "/profile/account/mail", "")).toBe(
      false,
    );
  });
});

describe("narrow-window title", () => {
  test("the top bar names the page on screen, and the Settings section it is on", () => {
    expect(navTitleForPath("/needs-you", "")).toBe("Review");
    expect(navTitleForPath("/profile/answers", "")).toBe("Saved answers");
    expect(navTitleForPath("/application/1", "")).toBe("Overture");
  });
});

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("collapsed rail state", () => {
  test("the sidebar is open until the person collapses it", () => {
    expect(readRailCollapsed(memoryStorage())).toBe(false);
  });

  test("a collapsed rail is remembered and reopened as collapsed", () => {
    const storage = memoryStorage();
    writeRailCollapsed(storage, true);

    expect(readRailCollapsed(storage)).toBe(true);

    writeRailCollapsed(storage, false);

    expect(readRailCollapsed(storage)).toBe(false);
  });
});
