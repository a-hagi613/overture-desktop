/**
 * Applies live events from WS /api/v1/events to the board (`docs/SPEC.md` §9, §15).
 *
 * The events stream carries state changes only, never answer content (§16), so this reducer needs nothing else.
 */

import type {
  ApplicationState,
  EventStreamMessage,
  NeedsYouReason,
} from "@overture/shared";

export interface BoardApplication {
  id: string;
  state: ApplicationState;
  needsYouReason: NeedsYouReason | null;
}

/**
 * Folds one event into the board's application list.
 * @param apps The applications currently on the board.
 * @param event One message from the events socket.
 * @returns A new list with the affected card updated. Unknown applications and non-card events return the input.
 */
export function applyEventToBoard<T extends BoardApplication>(
  apps: readonly T[],
  event: EventStreamMessage,
): readonly T[] {
  if (event.type === "today") {
    return apps;
  }

  if (!apps.some((app) => app.id === event.applicationId)) {
    return apps;
  }

  return apps.map((app): T => {
    if (app.id !== event.applicationId) {
      return app;
    }

    if (event.type === "needs_you") {
      return { ...app, state: "needs_you", needsYouReason: event.reason };
    }

    return { ...app, state: event.to, needsYouReason: null };
  });
}

/** A debounced refresh: many events in one window cause one refetch. */
export interface RefreshQueue {
  /** Asks for a refresh; the first call in a window schedules it. */
  schedule: () => void;
  /** Drops a pending refresh, for unmount. */
  cancel: () => void;
}

/**
 * Coalesces a burst of live events into one refetch.
 *
 * Applying each event to the cached list is cheap and immediate; refetching the engine on every frame of a fill
 * is not. One refresh per short window keeps timestamps and counts authoritative without a request per event.
 * @param refresh The refetch to run.
 * @param delayMs The quiet window, defaulting to the 150 ms quick motion token.
 * @returns The queue.
 */
export function createRefreshQueue(
  refresh: () => void,
  delayMs = 150,
): RefreshQueue {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    schedule: () => {
      if (timer !== null) {
        return;
      }

      timer = setTimeout(() => {
        timer = null;
        refresh();
      }, delayMs);
    },
    cancel: () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
