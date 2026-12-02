/**
 * The Calendar feed settings (Overture `src/web/lib/calendar-feed-api.ts`). The desktop app has no `.ics` feed
 * server, so the card is switched off (`web/src/lib/desktop-features.ts`) and every loader answers the typed
 * `unavailable` result. Shapes and the cache key are Overture's, unchanged.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { SurfaceUnavailableError } from "./desktop-features.ts";

const statusSchema = z.object({
  createdAt: z.number().nullable(),
  enabled: z.boolean(),
  rotatedAt: z.number().nullable(),
});

const issuedSchema = z.object({
  path: z.string().regex(/^\/calendar\/[A-Za-z0-9_-]{43}\.ics$/u),
  status: statusSchema,
});

export type CalendarFeedStatus = z.infer<typeof statusSchema>;

export type IssuedCalendarFeed = z.infer<typeof issuedSchema>;

export const CALENDAR_FEED_QUERY_KEY = ["calendar-feed"] as const;

/**
 * @returns The feed's status, or the typed `unavailable` result, thrown before any request.
 */
export async function loadCalendarFeed(): Promise<CalendarFeedStatus> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("calendar-feed");
}

/**
 * @returns The new feed path and status, or the typed `unavailable` result, thrown before any request.
 */
export async function issueCalendarFeed(): Promise<IssuedCalendarFeed> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("calendar-feed");
}

/**
 * @returns The feed's status after turning it off, or the typed `unavailable` result, thrown before any request.
 */
export async function revokeCalendarFeed(): Promise<CalendarFeedStatus> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("calendar-feed");
}

export function useCalendarFeed() {
  return useQuery({
    queryKey: CALENDAR_FEED_QUERY_KEY,
    queryFn: loadCalendarFeed,
    retry: false,
  });
}

/**
 * Turns the feed on, or rotates it. The returned path holds the only copy of the token: the caller keeps it in
 * memory and never writes it to the query cache, and the server never returns it again.
 *
 * @returns The mutation; its result is the new `/calendar/<token>.ics` path and the updated status.
 */
export function useIssueCalendarFeed() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: issueCalendarFeed,
    onSuccess: (body) => {
      queryClient.setQueryData<CalendarFeedStatus>(
        CALENDAR_FEED_QUERY_KEY,
        body.status,
      );
    },
  });
}

export function useRevokeCalendarFeed() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: revokeCalendarFeed,
    onSuccess: (status) => {
      queryClient.setQueryData<CalendarFeedStatus>(
        CALENDAR_FEED_QUERY_KEY,
        status,
      );
    },
  });
}
