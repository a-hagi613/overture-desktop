import { describe, expect, test } from "bun:test";

import type { ApplicationState, EventStreamMessage } from "@overture/shared";

import type { BoardApplication } from "../../web/src/lib/board-events.ts";

import {
  applyEventToBoard,
  createRefreshQueue,
} from "../../web/src/lib/board-events.ts";

const at = "2026-12-01T10:00:00.000Z";

function app(id: string, state: ApplicationState): BoardApplication {
  return { id, state, needsYouReason: null };
}

describe("§9 live board updates from WS /api/v1/events", () => {
  test("an application.state event moves that card to its new state", () => {
    const next = applyEventToBoard([app("a", "ready"), app("b", "ready")], {
      type: "application.state",
      applicationId: "a",
      from: "ready",
      to: "approved",
      at,
    } satisfies EventStreamMessage);

    expect(next.map((x) => [x.id, x.state])).toEqual([
      ["a", "approved"],
      ["b", "ready"],
    ]);
  });

  test("a needs_you event sets the state and reason on that card", () => {
    const next = applyEventToBoard([app("a", "filling")], {
      type: "needs_you",
      applicationId: "a",
      reason: "captcha",
      at,
    });

    expect(next).toEqual([
      { id: "a", state: "needs_you", needsYouReason: "captcha" },
    ]);
  });

  test("an event for an unknown application is ignored, not inserted", () => {
    const before = [app("a", "ready")];

    const next = applyEventToBoard(before, {
      type: "application.state",
      applicationId: "zzz",
      from: "ready",
      to: "approved",
      at,
    });

    expect(next).toEqual(before);
  });

  test("the today message does not change the board", () => {
    const before = [app("a", "ready")];

    const next = applyEventToBoard(before, {
      type: "today",
      summary: {
        ready: 1,
        needsYou: 0,
        inProgress: 0,
        submittedToday: 0,
        confirmedToday: 0,
        usedToday: 0,
        dailyCap: 10,
      },
    });

    expect(next).toBe(before);
  });

  test("a burst of events triggers one refetch instead of one per event", async () => {
    let refreshes = 0;

    const queue = createRefreshQueue(() => {
      refreshes += 1;
    }, 5);

    queue.schedule();
    queue.schedule();
    queue.schedule();

    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });

    expect(refreshes).toBe(1);

    queue.schedule();

    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });

    expect(refreshes).toBe(2);
  });

  test("cancel drops a pending refetch", async () => {
    let refreshes = 0;

    const queue = createRefreshQueue(() => {
      refreshes += 1;
    }, 5);

    queue.schedule();
    queue.cancel();

    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });

    expect(refreshes).toBe(0);
  });
});
