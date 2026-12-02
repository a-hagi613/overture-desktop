/**
 * The daily cap on AI scoring (`docs/SPEC.md` §8 step 6, issue #65).
 *
 * Scoring only orders the review queue, so a day may grade at most the setting's number of cards (default 10).
 * Every scoring call claims a slot first, and the claim is persisted in SQLite so a restart cannot hand out a
 * second day's allowance. A card that does not get a slot keeps a null score and stays in the queue, ordered by its
 * posting date; the next UTC day scores it.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import { settings as settingsTable } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../core/clock.ts";
import type { EngineDatabase } from "../db/open.ts";

/** The `settings` key the day's scoring count is persisted under. */
export const SCORE_ALLOWANCE_KEY = "ai.score-day";

const storedAllowanceSchema = z.object({
  day: z.string().min(1),
  scored: z.number().int().nonnegative(),
});

/** One day's persisted scoring count. */
type StoredAllowance = z.infer<typeof storedAllowanceSchema>;

/** Decides whether one more card may be scored today. */
export interface ScoreAllowance {
  /**
   * Claims one scoring slot for today.
   * @returns True when the card may be scored; false when today's limit is reached.
   */
  claim: () => boolean;
}

/**
 * Reads the stored count and treats another day as a fresh start.
 * @param database The engine database that holds the settings row.
 * @param day The current UTC day key.
 * @returns The day's count so far, zero for a new day.
 */
function scoredToday(database: EngineDatabase, day: string): StoredAllowance {
  const row = database.db
    .select()
    .from(settingsTable)
    .where(eq(settingsTable.key, SCORE_ALLOWANCE_KEY))
    .get();

  if (row === undefined) {
    return { day, scored: 0 };
  }

  try {
    const parsed = storedAllowanceSchema.safeParse(JSON.parse(row.value));

    if (!parsed.success || parsed.data.day !== day) {
      return { day, scored: 0 };
    }

    return parsed.data;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { day, scored: 0 };
    }

    throw error;
  }
}

/**
 * Builds the persistent daily scoring allowance.
 * @param input The database, the clock and the current Settings limit.
 * @returns The allowance scoring consults before every call.
 */
export function createScoreAllowance(input: {
  database: EngineDatabase;
  clock: Clock;
  limit: () => number;
}): ScoreAllowance {
  return {
    claim() {
      const day = input.clock.now().toISOString().slice(0, 10);
      const stored = scoredToday(input.database, day);
      const limit = Math.max(0, Math.floor(input.limit()));

      if (stored.scored >= limit) {
        return false;
      }

      const next: StoredAllowance = { day, scored: stored.scored + 1 };

      input.database.db
        .insert(settingsTable)
        .values({
          key: SCORE_ALLOWANCE_KEY,
          updatedAt: input.clock.now().toISOString(),
          value: JSON.stringify(next),
        })
        .onConflictDoUpdate({
          target: settingsTable.key,
          set: {
            updatedAt: input.clock.now().toISOString(),
            value: JSON.stringify(next),
          },
        })
        .run();

      return true;
    },
  };
}
