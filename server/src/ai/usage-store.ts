/**
 * The SQL for the two counted allowances: applications claimed and AI spent (`§11.2`, `§11.3`).
 *
 * Both live inside the AccountDO's eight §14.2 tables; nothing here reads or writes a job, answer or prompt.
 */

import { and, desc, eq, gte, sql } from "drizzle-orm";

import { aiUsage, quotaClaims } from "@overture/shared/db/server-schema";
import type { PlanKind } from "@overture/shared/plans";
import type { ServerDb } from "../db.ts";
import { randomToken } from "../crypto.ts";
import { usageWindow, utcMonth } from "../quota.ts";
import type { AiUsageMetadata } from "./budget.ts";

export interface ClaimCounts {
  usedToday: number;
  usedPeriod: number;
}

/** The subset of the database a read helper needs; a transaction handle satisfies it too. */
export type Reader = Pick<ServerDb, "select">;

/**
 * Counts the live quota claims a plan measures.
 * @param reader The database or transaction.
 * @param userId The account.
 * @param plan The plan in force.
 * @param nowMs The current instant.
 * @returns Today's count and the period's count.
 */
export function claimCountsFrom(
  reader: Reader,
  userId: string,
  plan: PlanKind,
  nowMs: number,
): ClaimCounts {
  const window = usageWindow(plan, nowMs);

  const active = and(
    eq(quotaClaims.userId, userId),
    eq(quotaClaims.state, "active"),
  );

  const today = reader
    .select({ value: sql<number>`count(*)` })
    .from(quotaClaims)
    .where(and(active, eq(quotaClaims.day, window.day)))
    .get();

  const period =
    window.sinceMs === null
      ? reader
          .select({ value: sql<number>`count(*)` })
          .from(quotaClaims)
          .where(active)
          .get()
      : reader
          .select({ value: sql<number>`count(*)` })
          .from(quotaClaims)
          .where(
            and(
              active,
              gte(
                quotaClaims.createdAt,
                new Date(window.sinceMs).toISOString(),
              ),
            ),
          )
          .get();

  return {
    usedToday: today?.value ?? 0,
    usedPeriod: period?.value ?? 0,
  };
}

/**
 * Counts the live quota claims a plan measures.
 * @param db The database.
 * @param userId The account.
 * @param plan The plan in force.
 * @param nowMs The current instant.
 * @returns Today's count and the period's count.
 */
export function claimCounts(
  db: ServerDb,
  userId: string,
  plan: PlanKind,
  nowMs: number,
): ClaimCounts {
  return claimCountsFrom(db, userId, plan, nowMs);
}

/**
 * What one account has spent on AI this month.
 * @param db The database.
 * @param userId The account.
 * @param month `YYYY-MM`.
 * @returns Micros spent.
 */
export function monthSpendMicros(
  db: ServerDb,
  userId: string,
  month: string,
): number {
  const row = db
    .select({ value: sql<number>`coalesce(sum(${aiUsage.costMicros}), 0)` })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), eq(aiUsage.month, month)))
    .get();

  return row?.value ?? 0;
}

export interface UsageRow {
  purpose: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
  at: string;
}

/**
 * Lists recorded AI metadata, newest first, with no bodies and no per-call content.
 * @param db The database.
 * @param limit How many rows.
 * @returns The metadata rows.
 */
export function recentUsage(db: ServerDb, limit = 100): UsageRow[] {
  return db
    .select({
      purpose: aiUsage.purpose,
      model: aiUsage.model,
      tokensIn: aiUsage.tokensIn,
      tokensOut: aiUsage.tokensOut,
      costMicros: aiUsage.costMicros,
      at: aiUsage.at,
    })
    .from(aiUsage)
    .orderBy(desc(aiUsage.at))
    .limit(limit)
    .all();
}

/**
 * Records one call's metadata. The row carries no prompt, response or identifier of any content.
 * @param db The database.
 * @param input The account, purpose, counts and instant.
 * @returns The new row id.
 */
export function recordUsage(
  db: ServerDb,
  input: {
    userId: string;
    purpose: string;
    usage: AiUsageMetadata;
    nowMs: number;
  },
): string {
  const id = `ai_${randomToken(12)}`;
  const at = new Date(input.nowMs).toISOString();

  db.insert(aiUsage)
    .values({
      id,
      userId: input.userId,
      month: utcMonth(input.nowMs),
      purpose: input.purpose,
      model: input.usage.model,
      tokensIn: input.usage.tokensIn,
      tokensOut: input.usage.tokensOut,
      costMicros: input.usage.costMicros,
      at,
    })
    .run();

  return id;
}
