import { describe, expect, test } from "bun:test";

import type { EventStreamMessage } from "@overture/shared";

import { connectLiveUpdates, onBoardMoved } from "./live-events.ts";

function fakeQueryClient() {
  const keys: string[][] = [];

  return {
    keys,
    invalidateQueries: (filters: { queryKey: readonly string[] }) => {
      keys.push([...filters.queryKey]);
    },
  };
}

describe("live-events", () => {
  test("refreshes the queries an application move touches and tells the Board", () => {
    const queryClient = fakeQueryClient();
    const moves: { applicationId: string; stage: string | null }[] = [];
    const emitters: ((event: EventStreamMessage) => void)[] = [];
    let closed = false;

    const stopBoard = onBoardMoved((event) => {
      moves.push({ applicationId: event.applicationId, stage: event.stage });
    });

    const teardown = connectLiveUpdates({
      queryClient,
      socket: (onEvent) => {
        emitters.push(onEvent);

        return {
          close: () => {
            closed = true;
          },
        };
      },
    });

    const [emit] = emitters;

    emit?.({
      applicationId: "app-1",
      at: "2026-12-02T12:00:00.000Z",
      from: "ready",
      to: "approved",
      type: "application.state",
    });

    expect(queryClient.keys).toContainEqual(["home"]);
    expect(queryClient.keys).toContainEqual(["board"]);
    expect(queryClient.keys).toContainEqual(["ready"]);
    expect(moves).toEqual([{ applicationId: "app-1", stage: "queued" }]);

    teardown();
    stopBoard();

    expect(closed).toBe(true);
  });

  test("refreshes today's counts without a Board move", () => {
    const queryClient = fakeQueryClient();
    const emitters: ((event: EventStreamMessage) => void)[] = [];
    const moves: unknown[] = [];

    const stopBoard = onBoardMoved((event) => {
      moves.push(event);
    });

    const teardown = connectLiveUpdates({
      queryClient,
      socket: (onEvent) => {
        emitters.push(onEvent);

        return { close: () => undefined };
      },
    });

    const [emit] = emitters;

    emit?.({
      summary: {
        confirmedToday: 1,
        dailyCap: 10,
        inProgress: 0,
        needsYou: 0,
        ready: 2,
        submittedToday: 1,
        usedToday: 1,
      },
      type: "today",
    });

    expect(queryClient.keys).toContainEqual(["today"]);
    expect(moves).toEqual([]);

    teardown();
    stopBoard();
  });
});
