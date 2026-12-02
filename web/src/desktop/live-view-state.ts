/**
 * The Live view's state machine (issue #182, `docs/SPEC.md` §10.6).
 *
 * The engine sends JPEG frames and says who has the wheel. Keeping the reduction here, away from the socket and
 * React, makes the rule testable: a take-over is only true after the engine says so, and a new frame clears a
 * previous end.
 */

import type { LiveServerMessage } from "@overture/shared";

/** What the Live view shows. */
export interface LiveViewState {
  /** The last JPEG frame, base64, or null before the first one. */
  frame: string | null;
  /** True after the engine ended the session. */
  ended: boolean;
  /** True while the person has the wheel, as the engine confirmed. */
  takenOver: boolean;
}

/** The view before the engine says anything. */
export const INITIAL_LIVE_VIEW_STATE: LiveViewState = {
  ended: false,
  frame: null,
  takenOver: false,
};

/**
 * Applies one message from `/api/v1/live`.
 * @param state The state before the message.
 * @param message The engine's message, already parsed against the shared contract.
 * @returns The state after it.
 */
export function applyLiveMessage(
  state: LiveViewState,
  message: LiveServerMessage,
): LiveViewState {
  switch (message.type) {
    case "frame": {
      return { ended: false, frame: message.jpeg, takenOver: state.takenOver };
    }

    case "take-over": {
      return { ...state, takenOver: true };
    }

    case "hand-back": {
      return { ...state, takenOver: false };
    }

    default: {
      return { ...state, ended: true, takenOver: false };
    }
  }
}
