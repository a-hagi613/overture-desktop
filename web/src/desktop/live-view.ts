/**
 * The Live view's socket connection (issue #182, `docs/SPEC.md` §10.6).
 *
 * The view opens `/api/v1/live` only while it is mounted and only when the route names an application. Frames and
 * wheel changes are reduced by `live-view-state.ts`; this hook sends the person's take-over, hand-back, text and
 * mapped clicks as the shared live-client contract.
 */

import { useEffect, useRef, useState } from "react";

import type { LiveClientMessage } from "@overture/shared";

import type { ManagedSocket } from "../lib/live-socket.ts";
import { openLiveSocket } from "../lib/live-socket.ts";
import type { PagePoint } from "../lib/live-view-point.ts";
import {
  INITIAL_LIVE_VIEW_STATE,
  applyLiveMessage,
} from "./live-view-state.ts";
import type { LiveViewState } from "./live-view-state.ts";

/** Opens the live socket; tests pass a fake. */
export type LiveSocketStarter = (
  onMessage: Parameters<typeof openLiveSocket>[0],
) => ManagedSocket;

/** What the Live view needs. */
export interface LiveViewDeps {
  /** The application whose page streams, or null when the route has none. */
  applicationId: string | null;
  /** The socket opener; the real one is used when this is omitted. */
  open?: LiveSocketStarter | undefined;
}

/** What the page can do with the wheel. */
export interface LiveViewController {
  state: LiveViewState;
  handBack: () => void;
  sendClick: (point: PagePoint) => void;
  sendText: (text: string) => void;
  takeOver: () => void;
}

interface OwnedState {
  applicationId: string | null;
  state: LiveViewState;
}

/**
 * Connects the Live view for as long as the page is mounted.
 * @param deps The application and an optional socket opener.
 * @returns The state and the person's actions.
 */
export function useLiveView(deps: LiveViewDeps): LiveViewController {
  const { applicationId, open } = deps;

  const [owned, setOwned] = useState<OwnedState>({
    applicationId: null,
    state: INITIAL_LIVE_VIEW_STATE,
  });

  const socket = useRef<ManagedSocket | null>(null);
  const start = open ?? openLiveSocket;

  useEffect(() => {
    const opened =
      applicationId === null
        ? null
        : start((message) => {
            setOwned((current) => ({
              applicationId,
              state: applyLiveMessage(
                current.applicationId === applicationId
                  ? current.state
                  : INITIAL_LIVE_VIEW_STATE,
                message,
              ),
            }));
          });

    socket.current = opened;

    return () => {
      socket.current = null;
      opened?.close();
    };
  }, [applicationId, start]);

  // State belongs to the application it was received for; a new application starts from the waiting view.
  const state =
    applicationId !== null && owned.applicationId === applicationId
      ? owned.state
      : INITIAL_LIVE_VIEW_STATE;

  const send = (message: LiveClientMessage): void => {
    socket.current?.send(message);
  };

  const takeOver = (): void => {
    if (applicationId !== null) {
      send({ applicationId, type: "take-over" });
    }
  };

  const handBack = (): void => {
    if (applicationId !== null) {
      send({ applicationId, type: "hand-back" });
    }
  };

  const sendText = (text: string): void => {
    if (state.takenOver && text !== "") {
      send({ event: { text, type: "text" }, type: "input" });
    }
  };

  const sendClick = (point: PagePoint): void => {
    if (state.takenOver) {
      send({
        event: {
          action: "click",
          button: "left",
          type: "pointer",
          x: point.x,
          y: point.y,
        },
        type: "input",
      });
    }
  };

  return { handBack, sendClick, sendText, state, takeOver };
}
