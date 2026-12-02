/**
 * The Calendar, on the web surface (Overture `src/web/lib/calendar-api.ts`). The desktop engine stores applications,
 * not interview and check-in entries, so the calendar is switched off (`web/src/lib/desktop-features.ts`) and this
 * adapter answers the typed `unavailable` result instead of an empty month. Shapes are Overture's, unchanged.
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { SurfaceUnavailableError } from "./desktop-features.ts";

export const CALENDAR_KINDS = [
  "sent",
  "stage",
  "checkin",
  "interview",
] as const;

export const CALENDAR_STAGES = [
  "applied",
  "screening",
  "interviewing",
  "offer",
  "closed",
] as const;

const calendarItemSchema = z.object({
  applicationId: z.string(),
  at: z.number(),
  closedReason: z.string().nullable(),
  company: z.string(),
  id: z.string(),
  kind: z.enum(CALENDAR_KINDS),
  source: z.enum(["system", "user", "email", "checkin", "admin"]).nullable(),
  stage: z.enum(CALENDAR_STAGES).nullable(),
  title: z.string(),
});

const calendarResponseSchema = z.object({
  items: z.array(calendarItemSchema),
  timeZone: z.string(),
});

export type CalendarItem = z.infer<typeof calendarItemSchema>;

export type CalendarResponse = z.infer<typeof calendarResponseSchema>;

export type CalendarKind = CalendarItem["kind"];

export interface CalendarRange {
  from: number;
  to: number;
}

/**
 * The Calendar for a window the browser draws in `gridZone`.
 * @param _range The window to load, in milliseconds since the epoch.
 * @param _gridZone The IANA time zone the browser draws the grid in.
 * @returns The window's items and the user's time zone, or the typed `unavailable` result, thrown before any request.
 */
export async function loadCalendar(
  _range: CalendarRange,
  _gridZone: string,
): Promise<CalendarResponse> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("calendar");
}

/**
 * The Calendar for a window the browser draws in `gridZone`. The desktop build has none, so the query is always in
 * its error state and the page shows its own load-failed card.
 * @param range The window to load, in milliseconds since the epoch.
 * @param gridZone The IANA time zone the browser draws the grid in.
 * @returns The query for the window's items and the user's time zone.
 */
export function useCalendar(range: CalendarRange, gridZone: string) {
  return useQuery({
    queryFn: async () => loadCalendar(range, gridZone),
    placeholderData: keepPreviousData,
    queryKey: ["calendar", range.from, range.to, gridZone],
    retry: false,
  });
}
