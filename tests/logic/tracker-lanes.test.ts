import { describe, expect, test } from "bun:test";

import type {
  ApplicationState,
  ApplicationSummary,
  NeedsYouReason,
} from "@overture/shared";

import {
  TRACKER_LANES,
  cardPillFor,
  groupApplicationsByLane,
  laneForApplication,
  laneForState,
} from "../../web/src/lib/tracker-lanes.ts";

function summary(
  id: string,
  state: ApplicationState,
  needsYouReason: NeedsYouReason | null = null,
): ApplicationSummary {
  return {
    ats: "greenhouse",
    company: "Example Labs",
    id,
    jobId: `job-${id}`,
    needsYouReason,
    place: "Remote",
    score: 82,
    stateChangedAt: "2026-12-01T10:00:00.000Z",
    state,
    submittedAt: null,
    title: "Platform engineer",
  };
}

describe("the Tracker lanes (Overture tracker-lanes.ts, desktop states)", () => {
  test("the board shows Queue, Applied and Closed in that order, with no Interviews lane", () => {
    expect(TRACKER_LANES.map((lane) => lane.key)).toEqual([
      "queue",
      "applied",
      "closed",
    ]);
  });

  test("Queue holds the states before submit, and Needs you cards", () => {
    for (const state of [
      "ready",
      "approved",
      "queued",
      "filling",
      "verifying",
      "submitting",
      "needs_you",
      "maybe_submitted",
    ] as const) {
      expect(laneForState(state)).toBe("queue");
    }
  });

  test("Applied holds submitted and confirmed, and Closed holds rejected and closed", () => {
    expect(laneForState("submitted")).toBe("applied");
    expect(laneForState("confirmed")).toBe("applied");
    expect(laneForState("rejected")).toBe("closed");
    expect(laneForState("closed")).toBe("closed");
  });

  test("states that are not on the board have no lane", () => {
    expect(laneForState("discovered")).toBeNull();
    expect(laneForState("prepping")).toBeNull();
    expect(laneForApplication(summary("a", "prepping"))).toBeNull();
  });

  test("each card gets Overture's status pill", () => {
    expect(cardPillFor(summary("a", "ready"))).toEqual({
      label: "Ready to send",
      variant: "ok",
    });
    expect(cardPillFor(summary("a", "approved"))).toEqual({
      label: "Queued · next in line",
      variant: "outline",
    });
    expect(cardPillFor(summary("a", "submitting"))).toEqual({
      label: "Sending",
      variant: "signal",
    });
    expect(cardPillFor(summary("a", "maybe_submitted"))).toEqual({
      label: "Checking with the employer",
      variant: "signal",
    });
    expect(cardPillFor(summary("a", "submitted"))).toEqual({
      label: "Applied",
      variant: "secondary",
    });
    expect(cardPillFor(summary("a", "closed"))).toEqual({
      label: "Closed",
      variant: "outline",
    });
  });

  test("a needs_you card asks for an account when the employer wants one, and for the user otherwise", () => {
    expect(cardPillFor(summary("a", "needs_you", "account_exists"))).toEqual({
      label: "Waiting for an account",
      variant: "need",
    });
    expect(cardPillFor(summary("a", "needs_you", "login_failed"))).toEqual({
      label: "Waiting for an account",
      variant: "need",
    });
    expect(cardPillFor(summary("a", "needs_you", "captcha"))).toEqual({
      label: "Needs you",
      variant: "need",
    });
  });

  test("groups applications per lane and keeps the engine's order inside a lane", () => {
    const groups = groupApplicationsByLane([
      summary("a", "ready"),
      summary("b", "submitted"),
      summary("c", "needs_you", "captcha"),
      summary("d", "ready"),
      summary("e", "prepping"),
      summary("f", "rejected"),
    ]);

    expect(groups.queue.map((row) => row.id)).toEqual(["a", "c", "d"]);
    expect(groups.applied.map((row) => row.id)).toEqual(["b"]);
    expect(groups.closed.map((row) => row.id)).toEqual(["f"]);
  });
});
