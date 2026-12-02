import { describe, expect, test } from "bun:test";

import type { ApplicationState } from "@overture/shared";

import type { BoardColumnKey } from "../../web/src/lib/board-lanes.ts";

import {
  BOARD_COLUMNS,
  columnForState,
  groupByColumn,
} from "../../web/src/lib/board-lanes.ts";

describe("§9 board columns", () => {
  test("the six columns appear in the spec order", () => {
    expect(BOARD_COLUMNS.map((c) => c.key)).toEqual([
      "ready",
      "approved",
      "submitting",
      "submitted",
      "needs_you",
      "closed",
    ]);
  });

  test("maps each state to exactly one column", () => {
    const expected: readonly (readonly [ApplicationState, BoardColumnKey])[] = [
      ["ready", "ready"],
      ["approved", "approved"],
      ["queued", "approved"],
      ["filling", "submitting"],
      ["verifying", "submitting"],
      ["submitting", "submitting"],
      ["submitted", "submitted"],
      ["confirmed", "submitted"],
      ["needs_you", "needs_you"],
      ["maybe_submitted", "needs_you"],
      ["rejected", "closed"],
      ["closed", "closed"],
    ];

    for (const [state, column] of expected) {
      expect(columnForState(state)).toBe(column);
    }
  });

  test("states that are not on the board have no column", () => {
    expect(columnForState("discovered")).toBeNull();
    expect(columnForState("prepping")).toBeNull();
  });

  test("groups applications and keeps their order within a column", () => {
    const groups = groupByColumn([
      { id: "a", state: "ready" },
      { id: "b", state: "queued" },
      { id: "c", state: "ready" },
      { id: "d", state: "prepping" },
    ]);

    expect(groups.ready.map((x) => x.id)).toEqual(["a", "c"]);
    expect(groups.approved.map((x) => x.id)).toEqual(["b"]);
    expect(groups.submitted).toEqual([]);
  });
});
