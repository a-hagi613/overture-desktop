/**
 * The Live view transport (`docs/SPEC.md` §10.6).
 *
 * While the executor has a page open it streams JPEG frames through this hub. Frames only exist while at least
 * one Live panel is subscribed, so nothing is captured when the panel is closed. A take-over marks the session as
 * the user's: the executor checks `takenOver()` before every engine action and waits, and the shell forwards the
 * user's pointer, key, text and scroll events through `input`. "Hand back" returns the wheel to the executor.
 */

import type {
  BrowserDriver,
  PointerOrKeyEvent,
} from "@overture/shared/browser-driver";
import type { LiveServerMessage } from "@overture/shared/api";

import type { Clock } from "../core/clock.ts";

/** One Live panel listening for frames and mode changes. */
export type LiveListener = (message: LiveServerMessage) => void;

/** The hub the executor, the engine server and the tests share. */
export interface LiveViewHub {
  /** Adds one panel; only subscribed panels receive frames. */
  subscribe: (listener: LiveListener) => () => void;
  /** Starts a session for one application and turns the screencast on. */
  begin: (applicationId: string, driver: BrowserDriver) => Promise<void>;
  /** Stops the screencast, tells every panel why the stream ended and releases the session. */
  end: (reason: "done" | "error" | "closed") => Promise<void>;
  /** Applies one take-over event while the session is the user's. */
  input: (event: PointerOrKeyEvent) => Promise<void>;
  /** Gives the session to the user; only the active application can be taken over. */
  takeOver: (applicationId: string) => boolean;
  /** Returns the session to the executor. */
  handBack: (applicationId: string) => boolean;
  /** Whether the user currently holds the wheel. */
  takenOver: () => boolean;
  /** The application whose page is streaming, or null. */
  activeApplicationId: () => string | null;
}

/** What the hub needs. */
export interface LiveViewHubOptions {
  clock: Clock;
}

/**
 * Builds the hub.
 * @param options The clock used to timestamp frames.
 * @returns The hub.
 */
export function createLiveViewHub(options: LiveViewHubOptions): LiveViewHub {
  const listeners = new Set<LiveListener>();
  let active: { applicationId: string; driver: BrowserDriver } | null = null;
  let heldByUser = false;
  // The executor opens and fills the page before the person opens the panel. Screencast frames are emitted as the
  // page changes, so without the latest one the panel would stay blank until the page moved again (§10.6).
  let latestFrame: LiveServerMessage | null = null;

  const publish = (message: LiveServerMessage): void => {
    for (const listener of listeners) {
      listener(message);
    }
  };

  return {
    activeApplicationId: () => active?.applicationId ?? null,
    begin: async (applicationId, driver) => {
      if (active !== null && active.applicationId !== applicationId) {
        await active.driver.screencast(false).catch(() => undefined);
      }

      active = { applicationId, driver };
      heldByUser = false;
      latestFrame = null;

      await driver.screencast(true, (jpeg) => {
        if (active?.applicationId !== applicationId) {
          return;
        }

        const message: LiveServerMessage = {
          at: options.clock.now().toISOString(),
          jpeg: Buffer.from(jpeg).toString("base64"),
          type: "frame",
        };

        latestFrame = message;

        if (listeners.size === 0) {
          return;
        }

        publish(message);
      });
    },
    end: async (reason) => {
      const session = active;

      active = null;
      heldByUser = false;
      latestFrame = null;

      if (session !== null) {
        await session.driver.screencast(false).catch(() => undefined);
      }

      publish({ reason, type: "ended" });
    },
    handBack: (applicationId) => {
      if (active?.applicationId !== applicationId) {
        return false;
      }

      heldByUser = false;
      publish({ applicationId, type: "hand-back" });

      return true;
    },
    input: async (event) => {
      if (active === null || !heldByUser) {
        return;
      }

      await active.driver.input(event);
    },
    subscribe: (listener) => {
      listeners.add(listener);

      const applicationId = active?.applicationId;

      if (applicationId !== undefined && heldByUser) {
        listener({ applicationId, type: "take-over" });
      }

      if (latestFrame !== null) {
        listener(latestFrame);
      }

      return () => {
        listeners.delete(listener);
      };
    },
    takeOver: (applicationId) => {
      if (active?.applicationId !== applicationId) {
        return false;
      }

      heldByUser = true;
      publish({ applicationId, type: "take-over" });

      return true;
    },
    takenOver: () => heldByUser,
  };
}
