/**
 * The engine's persistent AI credit guard (`docs/SPEC.md` §11.3, issue #65).
 *
 * Every AI call — a direct development key or the server pass-through — is counted against a daily call cap and a
 * monthly estimated cost cap before it is sent. The counters live in the engine's SQLite `settings` row so a
 * restart cannot reset them, and they roll over with the UTC day and month. Hitting either cap pauses AI work the
 * same way the server's `429` does: no call, no guessed answer, and prep still builds a card without a letter or a
 * score.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import { settings as settingsTable } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../core/clock.ts";
import type { EngineDatabase } from "../db/open.ts";

/** The `settings` key the counters are persisted under. */
export const AI_USAGE_KEY = "ai.usage";

/** The default hard cap on AI calls per UTC day while testing. */
export const DEFAULT_AI_DAILY_CALL_LIMIT = 40;

/** The default hard cap on estimated AI spend per UTC month, in micros of a US dollar ($3.00). */
export const DEFAULT_AI_MONTHLY_COST_MICROS = 3_000_000;

const aiUsageSchema = z.object({
  day: z.string().min(1),
  month: z.string().min(1),
  callsToday: z.number().int().nonnegative(),
  callsThisMonth: z.number().int().nonnegative(),
  costMicrosToday: z.number().int().nonnegative(),
  costMicrosThisMonth: z.number().int().nonnegative(),
});

/** The counters the guard keeps for one day and one month. */
export type AiUsage = z.infer<typeof aiUsageSchema>;

/** The caps the guard enforces. */
export interface AiCallLimits {
  dailyCalls: number;
  monthlyCostMicros: number;
}

/** Where the counters persist: SQLite in the engine, an object in a test. */
export interface AiUsageStore {
  read: () => AiUsage | null;
  write: (usage: AiUsage) => void;
}

/** Reserves calls against the two caps. */
export interface AiCallBudget {
  /**
   * Reserves `calls` calls at `estimateMicros` when they fit under both caps.
   * @param calls How many model calls the request makes (a batch member is one call).
   * @param estimateMicros The conservative cost estimate for those calls.
   * @returns True when the calls may be sent; false when a cap is reached.
   */
  take: (calls: number, estimateMicros: number) => boolean;
  /** The counters as of now, with a stale day or month already rolled over. */
  usage: () => AiUsage;
}

/**
 * The UTC day key.
 * @param at The current instant.
 * @returns The key, such as `2026-12-02`.
 */
function dayKey(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * The UTC month key.
 * @param at The current instant.
 * @returns The key, such as `2026-12`.
 */
function monthKey(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/**
 * Rolls the counters over when the day or the month has changed.
 * @param usage The stored counters, or null before the first call.
 * @param at The current instant.
 * @returns Counters that belong to `at`'s day and month.
 */
export function rollAiUsage(usage: AiUsage | null, at: Date): AiUsage {
  const day = dayKey(at);
  const month = monthKey(at);

  if (usage === null) {
    return {
      day,
      month,
      callsToday: 0,
      callsThisMonth: 0,
      costMicrosToday: 0,
      costMicrosThisMonth: 0,
    };
  }

  const sameDay = usage.day === day;
  const sameMonth = usage.month === month;

  return {
    day,
    month,
    callsToday: sameDay ? usage.callsToday : 0,
    callsThisMonth: sameMonth ? usage.callsThisMonth : 0,
    costMicrosToday: sameDay ? usage.costMicrosToday : 0,
    costMicrosThisMonth: sameMonth ? usage.costMicrosThisMonth : 0,
  };
}

/**
 * Builds the call budget over a persisted store and a fixed set of caps.
 * @param input The store, the caps and a clock (injected so tests can cross a day or month).
 * @returns The budget the AI client consults before every call.
 */
export function createAiCallBudget(input: {
  store: AiUsageStore;
  limits: AiCallLimits;
  now: () => Date;
}): AiCallBudget {
  const dailyCalls = Math.max(0, Math.floor(input.limits.dailyCalls));

  const monthlyCostMicros = Math.max(
    0,
    Math.floor(input.limits.monthlyCostMicros),
  );

  function current(): AiUsage {
    return rollAiUsage(input.store.read(), input.now());
  }

  return {
    take(calls, estimateMicros) {
      const usage = current();
      const wantedCalls = Math.max(1, Math.floor(calls));
      const wantedMicros = Math.max(0, Math.floor(estimateMicros));

      if (
        usage.callsToday + wantedCalls > dailyCalls ||
        usage.costMicrosThisMonth + wantedMicros > monthlyCostMicros
      ) {
        // Persist the rollover so the next day/month starts from a clean row, but never the refused call.
        input.store.write(usage);

        return false;
      }

      input.store.write({
        ...usage,
        callsToday: usage.callsToday + wantedCalls,
        callsThisMonth: usage.callsThisMonth + wantedCalls,
        costMicrosToday: usage.costMicrosToday + wantedMicros,
        costMicrosThisMonth: usage.costMicrosThisMonth + wantedMicros,
      });

      return true;
    },
    usage: current,
  };
}

/**
 * The real store: one JSON row in the engine's `settings` table.
 * @param input The database and the clock used for `updated_at`.
 * @returns The persistent usage store.
 */
export function databaseAiUsageStore(input: {
  database: EngineDatabase;
  clock: Clock;
}): AiUsageStore {
  return {
    read: () => {
      const row = input.database.db
        .select()
        .from(settingsTable)
        .where(eq(settingsTable.key, AI_USAGE_KEY))
        .get();

      if (row === undefined) {
        return null;
      }

      try {
        const parsed = aiUsageSchema.safeParse(JSON.parse(row.value));

        return parsed.success ? parsed.data : null;
      } catch (error) {
        if (error instanceof SyntaxError) {
          return null;
        }

        throw error;
      }
    },
    write: (usage) => {
      const value = JSON.stringify(usage);

      input.database.db
        .insert(settingsTable)
        .values({
          key: AI_USAGE_KEY,
          updatedAt: input.clock.now().toISOString(),
          value,
        })
        .onConflictDoUpdate({
          target: settingsTable.key,
          set: { updatedAt: input.clock.now().toISOString(), value },
        })
        .run();
    },
  };
}
