import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ApplicationSummary } from "@overture/shared";

import { applyEventToBoard } from "./board-events.ts";
import { openEventsSocket } from "./live-socket.ts";
import { applicationKeys } from "./review-queries.ts";

/**
 * Keeps the board's cache in step with `WS /api/v1/events`. Each event is applied at once; the list is then
 * refetched so timestamps and counts come from the engine, not from the socket alone.
 * @returns Whether the events socket is connected.
 */
export function useLiveBoard(): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = openEventsSocket((event) => {
      client.setQueryData<ApplicationSummary[]>(
        applicationKeys.list(),
        (previous) =>
          previous === undefined
            ? previous
            : [...applyEventToBoard(previous, event)],
      );
      void client.invalidateQueries({ queryKey: applicationKeys.all });
    }, setConnected);

    return () => socket.close();
  }, [client]);

  return connected;
}
