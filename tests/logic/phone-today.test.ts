import { describe, expect, test } from "bun:test";

import { todayViewFrom } from "@overture/web/phone/today-view";

const SUMMARY = {
  ready: 3,
  needsYou: 1,
  inProgress: 0,
  submittedToday: 2,
  confirmedToday: 1,
  usedToday: 2,
  dailyCap: 10,
};

describe("§13 phone Today view", () => {
  test("a verified answer shows the live counts", () => {
    const view = todayViewFrom(
      {
        kind: "answer",
        status: 200,
        body: JSON.stringify({ type: "today", summary: SUMMARY }),
      },
      null,
    );

    expect(view).toEqual({
      kind: "ready",
      counts: { ready: 3, needsYou: 1, submittedToday: 2, confirmedToday: 1 },
    });
  });

  test("a desktop that is off shows offline with the last time it was seen", () => {
    const seen = "2026-12-02T09:00:00.000Z";

    expect(todayViewFrom({ kind: "offline" }, seen)).toEqual({
      kind: "offline",
      lastSeen: seen,
    });
  });

  test("with no earlier sighting the offline view says so rather than inventing a time", () => {
    expect(todayViewFrom({ kind: "offline" }, null)).toEqual({
      kind: "offline",
      lastSeen: null,
    });
  });

  test("a body that does not match the summary shape is an error, never a guessed count", () => {
    expect(
      todayViewFrom(
        {
          kind: "answer",
          status: 200,
          body: JSON.stringify({ ready: "lots" }),
        },
        null,
      ),
    ).toEqual({ kind: "error" });
  });

  test("a refused or failed answer is an error", () => {
    expect(
      todayViewFrom({ kind: "answer", status: 500, body: "{}" }, null),
    ).toEqual({ kind: "error" });
    expect(
      todayViewFrom({ kind: "answer", status: 403, body: "{}" }, null),
    ).toEqual({ kind: "error" });
  });

  test("no pairing shows the unpaired view, which asks the user to pair", () => {
    expect(todayViewFrom({ kind: "unpaired" }, null)).toEqual({
      kind: "unpaired",
    });
  });
});
