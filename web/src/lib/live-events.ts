/**
 * Live updates from the engine's `/api/v1/events` socket (`docs/SPEC.md` §10.6, §15).
 *
 * The engine sends state changes, needs-you and today's summary over one authenticated WebSocket; this adapter
 * refreshes the query keys each event changes and forwards application moves to the Board. It never carries answer
 * content, and it never writes state of its own.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import type { EventStreamMessage } from "@overture/shared";

import { stageForState } from "./board-api.ts";
import { openEventsSocket } from "./live-socket.ts";

/** One Board move as the socket reported it. */
export interface BoardMovedEvent {
  applicationId: string;
  fromStage: string | null;
  source: string | null;
  stage: string | null;
}

const boardMovedListeners = new Set<(event: BoardMovedEvent) => void>();

/**
 * Subscribes to Board moves from the events socket.
 * @param listener Called for each state change that has a Board stage.
 * @returns The unsubscribe function.
 */
export function onBoardMoved(listener: (event: BoardMovedEvent) => void) {
  boardMovedListeners.add(listener);

  return () => {
    boardMovedListeners.delete(listener);
  };
}

/** The query keys each engine event refreshes. */
export const TOPIC_QUERY_KEYS: Readonly<
  Record<EventStreamMessage["type"], readonly (readonly string[])[]>
> = {
  "application.state": [
    ["home"],
    ["nav"],
    ["board"],
    ["ready"],
    ["application"],
    ["reviews"],
  ],
  needs_you: [["home"], ["nav"], ["board"], ["ready"], ["reviews"]],
  today: [["home"], ["nav"], ["today"]],
};

/** The slice of TanStack Query's client the hook needs; the real client satisfies it. */
export interface LiveQueryClient {
  invalidateQueries: (filters: {
    queryKey: readonly string[];
  }) => Promise<void> | void;
}

/** An open events socket, narrowed to closing it. */
export interface LiveSocketHandle {
  close: () => void;
}

/** Opens the engine events socket; tests pass a stub. */
export type LiveSocketStarter = (
  onEvent: (event: EventStreamMessage) => void,
) => LiveSocketHandle;

/** What live updates need to run. */
export interface LiveUpdateDeps {
  queryClient: LiveQueryClient;
  socket?: LiveSocketStarter;
}

/**
 * Connects live updates and returns the teardown the effect calls on unmount.
 * @param deps The query client and an optional socket starter for tests.
 * @returns The teardown.
 */
export function connectLiveUpdates(deps: LiveUpdateDeps): () => void {
  const start: LiveSocketStarter =
    deps.socket ?? ((onEvent) => openEventsSocket(onEvent));

  const handleEvent = (event: EventStreamMessage) => {
    for (const queryKey of TOPIC_QUERY_KEYS[event.type]) {
      void deps.queryClient.invalidateQueries({ queryKey });
    }

    if (event.type === "application.state") {
      const moved: BoardMovedEvent = {
        applicationId: event.applicationId,
        fromStage: stageForState(event.from),
        source: "system",
        stage: stageForState(event.to),
      };

      for (const listener of boardMovedListeners) {
        listener(moved);
      }
    }
  };

  const handle = start(handleEvent);

  return () => {
    handle.close();
  };
}

/** Subscribes the page to live updates for as long as it is mounted. */
export function useLiveUpdates() {
  const queryClient = useQueryClient();

  useEffect(() => connectLiveUpdates({ queryClient }), [queryClient]);
}
