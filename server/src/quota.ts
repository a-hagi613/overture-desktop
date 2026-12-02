/**
 * Plans, daily caps and quota claims (`docs/SPEC.md` §11.2, §14.2).
 *
 * The pure half lives here so the plan table, the day boundary and the claim arithmetic are tested without a
 * database. The Durable Object turns these decisions into rows in `quota_claims`, exactly the eight tables of
 * §14.2 and nothing more.
 */

import {
  evaluateQuota,
  parsePlanKind,
  planLimits,
} from "@overture/shared/plans";
import type { PlanKind } from "@overture/shared/plans";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * UTC calendar day, the boundary the server counts a "day" at.
 * @param atMs The instant.
 * @returns `YYYY-MM-DD`.
 */
export function utcDay(atMs: number): string {
  return new Date(atMs).toISOString().slice(0, 10);
}

/**
 * UTC calendar month, the boundary the AI budget counts a "month" at.
 * @param atMs The instant.
 * @returns `YYYY-MM`.
 */
export function utcMonth(atMs: number): string {
  return new Date(atMs).toISOString().slice(0, 7);
}

export interface UsageWindow {
  /** The claim counts toward this day's cap. */
  day: string;
  /**
   * Claims created at or after this instant count toward the period, or null when the plan counts all time
   * (`trial`) or has no period (`owner`).
   */
  sinceMs: number | null;
}

/**
 * The window one plan's period cap is measured over.
 * @param plan The account's plan.
 * @param nowMs The instant the claim arrives.
 * @returns The day and the rolling window.
 */
export function usageWindow(plan: PlanKind, nowMs: number): UsageWindow {
  const limits = planLimits(plan);

  return {
    day: utcDay(nowMs),
    sinceMs:
      limits.periodDays === null ? null : nowMs - limits.periodDays * DAY_MS,
  };
}

export type ClaimState = "active" | "released" | null;

export interface ClaimContext {
  plan: PlanKind;
  usedToday: number;
  usedPeriod: number;
  /** Whether this application already holds a claim. */
  existing: ClaimState;
}

export interface ClaimDecision {
  allowed: boolean;
  reason: "ok" | "daily_cap" | "period_cap";
  /** What the caller may still claim today, or null for the unlimited owner plan. */
  remainingToday: number | null;
  /** Whether this claim is a new use of the allowance (false for a repeated claim). */
  counts: boolean;
}

/**
 * Decides one quota claim, idempotently for an application that already holds one.
 *
 * A repeated claim for the same application never consumes a second application of the allowance; it reports the
 * allowance left. A released claim may be claimed again because the submit never happened.
 * @param context The plan, the current counts and any claim this application already holds.
 * @returns The decision the route returns.
 */
export function decideClaim(context: ClaimContext): ClaimDecision {
  if (context.existing === "active") {
    const evaluation = evaluateQuota({
      plan: context.plan,
      usedToday: context.usedToday,
      usedPeriod: context.usedPeriod,
    });

    return {
      allowed: true,
      reason: "ok",
      remainingToday: evaluation.remainingToday,
      counts: false,
    };
  }

  const evaluation = evaluateQuota({
    plan: context.plan,
    usedToday: context.usedToday,
    usedPeriod: context.usedPeriod,
  });

  if (!evaluation.allowed) {
    return {
      allowed: false,
      reason: evaluation.reason === "daily_cap" ? "daily_cap" : "period_cap",
      remainingToday: evaluation.remainingToday,
      counts: false,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    remainingToday:
      evaluation.remainingToday === null
        ? null
        : Math.max(evaluation.remainingToday - 1, 0),
    counts: true,
  };
}

/**
 * The plan an account is on, read from its `plans` row kind.
 * @param kind The stored plan name.
 * @returns The plan, or null when the stored value is not one of the four.
 */
export function planFromRow(kind: string): PlanKind | null {
  return parsePlanKind(kind);
}

/** The claim states stored in `quota_claims.state`. */
export const CLAIM_ACTIVE = "active";
export const CLAIM_RELEASED = "released";
