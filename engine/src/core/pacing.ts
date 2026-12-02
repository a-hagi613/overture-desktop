/**
 * Pacing (`docs/SPEC.md` §10.1).
 *
 * Three independent limits gate a submit: one per company per calendar day, three per company in a rolling
 * seven days, and at least 180 seconds between submits to the same ATS family. The user's daily limit sits on
 * top. A "day" is the user's own time zone; the timestamps themselves are always stored in UTC.
 *
 * The history lives in the append-only `events` table (`kind = "submit"`) with the `pacing` table holding the
 * latest submit per company and per ATS family, exactly as §14.1 describes.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Ats } from "@overture/shared/ats";
import { events, pacing } from "@overture/shared/db/desktop-schema";

import type { EngineDatabase } from "../db/open.ts";

/** Why pacing refused a submit. */
export type PacingRefusal =
  "company_daily" | "company_weekly" | "ats_cooldown" | "user_daily";

/** One pacing decision. `retryAfterSeconds` is known for the ATS cooldown and null for day-based limits. */
export interface PacingDecision {
  allowed: boolean;
  reason: "ok" | PacingRefusal;
  retryAfterSeconds: number | null;
}

/** One submit the engine recorded; the history is what later decisions read. */
export interface SubmitRecord {
  companyKey: string;
  ats: Ats;
  at: Date;
  applicationId?: string;
}

/** What a pacing check needs to know. */
export interface PacingRequest {
  companyKey: string;
  ats: Ats;
  at: Date;
  timeZone: string;
  /** The user's daily limit, or null when it is off. */
  dailyLimit: number | null;
}

/** The pacing surface the scheduler and the routes share. */
export interface PacingService {
  evaluate: (request: PacingRequest) => PacingDecision;
  recordSubmit: (record: SubmitRecord) => void;
  submitsToday: (at: Date, timeZone: string) => number;
}

/** The minimum gap between two submits to one ATS family (§10.1). */
export const ATS_COOLDOWN_SECONDS = 180;

/** The rolling company window (§10.1). */
export const COMPANY_WINDOW_DAYS = 7;

/** The most submits one company may receive in the rolling window (§10.1). */
export const COMPANY_WINDOW_LIMIT = 3;

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

const SubmitEventSchema = z.object({
  companyKey: z.string().min(1),
  ats: z.string().min(1),
  at: z.iso.datetime({ offset: true }),
});

type SubmitEvent = z.infer<typeof SubmitEventSchema>;

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();

function wallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = wallClockFormatters.get(timeZone);

  if (existing !== undefined) {
    return existing;
  }

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  wallClockFormatters.set(timeZone, formatter);

  return formatter;
}

/** One wall-clock reading in the user's time zone. */
interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockParts(at: Date, timeZone: string): WallClockParts {
  const parts = wallClockFormatter(timeZone).formatToParts(at);
  const values = new Map<string, string>();

  for (const part of parts) {
    values.set(part.type, part.value);
  }

  const number = (key: string): number => {
    const value = values.get(key);

    return value === undefined ? 0 : Number(value);
  };

  return {
    year: number("year"),
    month: number("month"),
    day: number("day"),
    hour: number("hour"),
    minute: number("minute"),
    second: number("second"),
  };
}

/**
 * The user's calendar day for one instant, as `YYYY-MM-DD` (§10.1).
 * @param at The instant, stored in UTC.
 * @param timeZone The user's IANA time zone.
 * @returns The local calendar day.
 */
export function calendarDayKey(at: Date, timeZone: string): string {
  const parts = wallClockParts(at, timeZone);
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");

  return `${String(parts.year)}-${month}-${day}`;
}

/**
 * The UTC instant at which the user's local day containing `at` began.
 * @param at The instant.
 * @param timeZone The user's IANA time zone.
 * @returns The start of that local day in UTC.
 */
export function startOfLocalDay(at: Date, timeZone: string): Date {
  const parts = wallClockParts(at, timeZone);
  const seconds = Math.floor(at.getTime() / 1000) * 1000;

  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  const offsetMilliseconds = localAsUtc - seconds;
  const localMidnightAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day);

  return new Date(localMidnightAsUtc - offsetMilliseconds);
}

function readHistory(database: EngineDatabase): SubmitEvent[] {
  const rows = database.db
    .select()
    .from(events)
    .where(eq(events.kind, "submit"))
    .all();

  const history: SubmitEvent[] = [];

  for (const row of rows) {
    try {
      history.push(SubmitEventSchema.parse(JSON.parse(row.data)));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) {
        continue;
      }

      throw error;
    }
  }

  return history;
}

function countBy(
  history: readonly SubmitEvent[],
  matches: (submit: SubmitEvent) => boolean,
): number {
  let total = 0;

  for (const submit of history) {
    if (matches(submit)) {
      total += 1;
    }
  }

  return total;
}

/**
 * Builds the pacing service.
 * @param database The open database.
 * @returns The service.
 */
export function createPacingService(database: EngineDatabase): PacingService {
  const recordSubmit = (record: SubmitRecord): void => {
    const at = record.at.toISOString();

    database.sqlite.transaction(() => {
      const values: typeof events.$inferInsert = {
        at,
        kind: "submit",
        data: JSON.stringify({
          companyKey: record.companyKey,
          ats: record.ats,
          at,
        }),
      };

      if (record.applicationId !== undefined) {
        values.applicationId = record.applicationId;
      }

      database.db.insert(events).values(values).run();

      database.db
        .insert(pacing)
        .values({
          scope: "company",
          key: record.companyKey,
          lastSubmitAt: at,
        })
        .onConflictDoUpdate({
          target: [pacing.scope, pacing.key],
          set: { lastSubmitAt: at },
        })
        .run();

      database.db
        .insert(pacing)
        .values({
          scope: "ats",
          key: record.ats,
          lastSubmitAt: at,
        })
        .onConflictDoUpdate({
          target: [pacing.scope, pacing.key],
          set: { lastSubmitAt: at },
        })
        .run();
    })();
  };

  const submitsToday = (at: Date, timeZone: string): number => {
    const today = calendarDayKey(at, timeZone);

    return countBy(
      readHistory(database),
      (submit) => calendarDayKey(new Date(submit.at), timeZone) === today,
    );
  };

  const evaluate = (request: PacingRequest): PacingDecision => {
    const history = readHistory(database);
    const now = request.at.getTime();
    const today = calendarDayKey(request.at, request.timeZone);

    const companyToday = countBy(
      history,
      (submit) =>
        submit.companyKey === request.companyKey &&
        calendarDayKey(new Date(submit.at), request.timeZone) === today,
    );

    if (companyToday >= 1) {
      return {
        allowed: false,
        reason: "company_daily",
        retryAfterSeconds: null,
      };
    }

    const companyWindow = countBy(
      history,
      (submit) =>
        submit.companyKey === request.companyKey &&
        now - new Date(submit.at).getTime() <
          COMPANY_WINDOW_DAYS * DAY_MILLISECONDS,
    );

    if (companyWindow >= COMPANY_WINDOW_LIMIT) {
      return {
        allowed: false,
        reason: "company_weekly",
        retryAfterSeconds: null,
      };
    }

    let latestSameAts: number | null = null;

    for (const submit of history) {
      if (submit.ats !== request.ats) {
        continue;
      }

      const submittedAt = new Date(submit.at).getTime();

      if (latestSameAts === null || submittedAt > latestSameAts) {
        latestSameAts = submittedAt;
      }
    }

    if (latestSameAts !== null) {
      const elapsed = now - latestSameAts;
      const cooldown = ATS_COOLDOWN_SECONDS * 1000;

      if (elapsed < cooldown) {
        return {
          allowed: false,
          reason: "ats_cooldown",
          retryAfterSeconds: Math.ceil((cooldown - elapsed) / 1000),
        };
      }
    }

    if (request.dailyLimit !== null) {
      const usedToday = countBy(
        history,
        (submit) =>
          calendarDayKey(new Date(submit.at), request.timeZone) === today,
      );

      if (usedToday >= request.dailyLimit) {
        return {
          allowed: false,
          reason: "user_daily",
          retryAfterSeconds: null,
        };
      }
    }

    return { allowed: true, reason: "ok", retryAfterSeconds: null };
  };

  return { evaluate, recordSubmit, submitsToday };
}
