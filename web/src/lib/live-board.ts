import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ApplicationSummary } from "@overture/shared";

import { applyEventToBoard, createRefreshQueue } from "./board-events.ts";
import { openEventsSocket } from "./live-socket.ts";
import { applicationKeys } from "./review-queries.ts";

/**
 * Keeps the board's cache in step with `WS /api/v1/events`. Each event is applied at once; a burst of events then
 * triggers one refetch after a short quiet window, so a fill does not send a request per state change.
 * @returns Whether the events socket is connected.
 */
export function useLiveBoard(): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const refreshes = createRefreshQueue(() => {
      void client.invalidateQueries({ queryKey: applicationKeys.all });
    });

    const socket = openEventsSocket((event) => {
      client.setQueryData<ApplicationSummary[]>(
        applicationKeys.list(),
        (previous) => {
          if (previous === undefined) {
            return previous;
          }

          const next = applyEventToBoard(previous, event);

          // An event for another screen's card changes nothing here, so keep the same array and skip a render.
          return next === previous ? previous : [...next];
        },
      );

      // The socket's opening `today` frame changes no card, and the board just fetched its list.
      if (event.type !== "today") {
        refreshes.schedule();
      }
    }, setConnected);

    return () => {
      refreshes.cancel();
      socket.close();
    };
  }, [client]);

  return connected;
}
