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
