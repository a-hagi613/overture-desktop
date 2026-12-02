/**
 * The search dialog's matching (Overture's workspace search, limited to what the desktop has): nav destinations
 * and application cards by company or title. Pure functions, so the dialog and the tests share one rule.
 */

import { describe, expect, test } from "bun:test";

import {
  matchCards,
  matchDestinations,
} from "../../web/src/lib/workspace-search.ts";

const CARDS = [
  {
    id: "app-1",
    company: "Northwind Labs",
    title: "Platform engineer",
    state: "ready",
  },
  {
    id: "app-2",
    company: "Contoso Tools",
    title: "Data analyst",
    state: "ready",
  },
  {
    id: "app-3",
    company: "Fabrikam Works",
    title: "Platform engineer",
    state: "needs_you",
  },
] as const;

describe("workspace search matching", () => {
  test("destinations match by name, ignoring case, and an empty query matches none", () => {
    expect(matchDestinations("REVIEW").map((item) => item.to)).toEqual([
      "/needs-you",
    ]);
    expect(matchDestinations("settings").map((item) => item.to)).toEqual([
      "/settings",
    ]);
    expect(matchDestinations("   ")).toEqual([]);
  });

  test("cards match by company or by title", () => {
    expect(matchCards("northwind", CARDS).map((card) => card.id)).toEqual([
      "app-1",
    ]);
    expect(matchCards("platform", CARDS).map((card) => card.id)).toEqual([
      "app-1",
      "app-3",
    ]);
  });

  test("an empty query returns no cards, and a miss returns none", () => {
    expect(matchCards("", CARDS)).toEqual([]);
    expect(matchCards("no such company", CARDS)).toEqual([]);
  });
});
