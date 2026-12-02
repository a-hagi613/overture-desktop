import { describe, expect, test } from "bun:test";

import {
  HOME_RANGE_KEYS,
  HOME_RANGE_LABELS,
  isAllCaughtUp,
  isHomeRangeKey,
} from "./home-bands.ts";

describe("Home ranges", () => {
  test("the chart offers 7D, 30D and 90D, in that order, labelled as Overture labels them", () => {
    expect(HOME_RANGE_KEYS).toEqual(["7D", "30D", "90D"]);
    expect(HOME_RANGE_LABELS).toEqual({
      "7D": "7D",
      "30D": "30D",
      "90D": "90D",
    });
  });

  test("only the three range keys are accepted from a segmented control", () => {
    expect(isHomeRangeKey("30D")).toBe(true);
    expect(isHomeRangeKey("1Y")).toBe(false);
  });
});

describe("All caught up", () => {
  const quiet = { ready: 0, needsYou: 0 };

  test("applies when nothing is ready to approve and nothing needs an answer", () => {
    expect(isAllCaughtUp(quiet)).toBe(true);
  });

  test("does not apply while a card is ready to approve", () => {
    expect(isAllCaughtUp({ ...quiet, ready: 1 })).toBe(false);
  });

  test("does not apply while a card needs the person's answer", () => {
    expect(isAllCaughtUp({ ...quiet, needsYou: 2 })).toBe(false);
  });
});
