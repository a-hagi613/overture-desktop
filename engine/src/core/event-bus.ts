/**
 * The in-process event stream behind `WS /api/v1/events` (`docs/SPEC.md` §15, §16).
 *
 * State changes and Needs-you reasons are published here after their transaction commits. Messages carry ids,
 * states and reasons only; no answer value, resume text or mail body ever reaches this bus.
 */

import type { EventStreamMessage } from "@overture/shared/api";

/** One subscriber receives every published message. */
export type EventListener = (message: EventStreamMessage) => void;

/** The publish/subscribe surface the application service and the WebSocket route share. */
export interface EventBus {
  /** Publishes one message to every subscriber. */
  publish: (message: EventStreamMessage) => void;
  /** Adds a subscriber and returns the function that removes it. */
  subscribe: (listener: EventListener) => () => void;
}

/**
 * Creates an in-memory event bus.
 * @returns The bus.
 */
export function createEventBus(): EventBus {
  const listeners = new Set<EventListener>();

  return {
    publish: (message) => {
      for (const listener of listeners) {
        listener(message);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}
