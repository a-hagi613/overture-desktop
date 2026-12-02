/**
 * The phone's reads from the desktop (`docs/SPEC.md` §13): one allowed route through the relay, shaped into the view
 * a screen shows. The last time the desktop answered is kept on the phone so an offline screen can say when.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import type { z } from "zod";

import {
  browserRelayTransport,
  indexedDbPairingStore,
} from "./browser-adapters.ts";
import { readViewFrom } from "./read-view.ts";
import type { ReadView } from "./read-view.ts";
import { requestFromDesktop } from "./relay-client.ts";
import type { RequestOutcome } from "./relay-client.ts";

/** How long a read waits for the desktop before the screen says it is offline. */
export const PHONE_READ_TIMEOUT_MS = 8000;

/** How often a visible screen asks again. */
const REFRESH_MS = 60_000;

const LAST_SEEN_KEY = "overture.phone.lastSeen";

/**
 * When the desktop last answered, as the phone remembers it.
 * @returns An ISO timestamp, or null when the phone has never heard from the desktop.
 */
export function readLastSeen(): string | null {
  try {
    return globalThis.localStorage.getItem(LAST_SEEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Makes one allowed read through the relay and remembers when the desktop answered.
 * @param path The route, from the phone allow-list.
 * @returns The relay's outcome.
 */
export async function readFromDesktop(path: string): Promise<RequestOutcome> {
  const outcome = await requestFromDesktop(path, {
    store: indexedDbPairingStore(),
    transport: browserRelayTransport(globalThis.location.origin),
    timeoutMs: PHONE_READ_TIMEOUT_MS,
  });

  if (outcome.kind === "answer") {
    try {
      globalThis.localStorage.setItem(LAST_SEEN_KEY, new Date().toISOString());
    } catch {
      // Private browsing can refuse storage; the screen then just says it has not heard from the desktop.
    }
  }

  return outcome;
}

/**
 * A screen's read: refreshed while it is open, and shaped into a view.
 * @param path The route, from the phone allow-list.
 * @param schema The shape the answer must have.
 * @returns The query, whose data is the view.
 */
export function usePhoneRead<S extends z.ZodType>(path: string, schema: S) {
  const query = useQuery({
    queryKey: ["phone-read", path],
    queryFn: async (): Promise<ReadView<z.infer<S>>> => {
      try {
        const outcome = await readFromDesktop(path);

        return readViewFrom(outcome, schema, readLastSeen());
      } catch {
        // A read that throws is an error the person can retry, never a screen that waits forever.
        return { kind: "error" };
      }
    },
    refetchInterval: REFRESH_MS,
    retry: false,
  });

  const refresh = useMutation({ mutationFn: async () => query.refetch() });

  return { ...query, retry: () => refresh.mutate() };
}
