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
  NAV_BOTTOM,
  NAV_PROFILE,
} from "../../web/src/lib/nav-model.ts";
import {
  readRailCollapsed,
  writeRailCollapsed,
} from "../../web/src/lib/rail-state.ts";

describe("app shell navigation", () => {
  test("the Applications group keeps Overture's order and maps to Board, Review and Needs you", () => {
    expect(NAV_APPLICATIONS.map((item) => item.key)).toEqual([
      "board",
      "review",
      "needs-you",
    ]);
    expect(NAV_APPLICATIONS.map((item) => item.to)).toEqual([
      "/board",
      "/review",
      "/needs-you",
    ]);
  });

  test("the Profile group points at the Settings sections, in Overture's order", () => {
    expect(NAV_PROFILE.map((item) => item.to)).toEqual([
      "/settings#settings-details",
      "/settings#settings-preferences",
      "/settings#settings-bank",
    ]);
  });

  test("Health and Settings sit in the bottom group; Matches, Inbox, Calendar and Onboarding are not in the sidebar", () => {
    expect(NAV_BOTTOM.map((item) => item.to)).toEqual(["/health", "/settings"]);

    const everything = [...NAV_APPLICATIONS, ...NAV_PROFILE, ...NAV_BOTTOM].map(
      (item) => item.to,
    );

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

  test("isNavActive matches a route; a Settings anchor needs its own hash; Settings alone matches the page", () => {
    expect(isNavActive("/board", "/board", "")).toBe(true);
    expect(isNavActive("/board", "/review", "")).toBe(false);
    expect(
      isNavActive("/settings#settings-bank", "/settings", "#settings-bank"),
    ).toBe(true);
    expect(
      isNavActive("/settings#settings-bank", "/settings", "#settings-mail"),
    ).toBe(false);
    expect(isNavActive("/settings", "/settings", "#settings-bank")).toBe(true);
    expect(isNavActive("/settings", "/review", "")).toBe(false);
  });
});

describe("narrow-window title", () => {
  test("the top bar names the page on screen, and the Settings section it is on", () => {
    expect(navTitleForPath("/needs-you", "")).toBe("Needs you");
    expect(navTitleForPath("/settings", "#settings-bank")).toBe(
      "Question bank",
    );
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
