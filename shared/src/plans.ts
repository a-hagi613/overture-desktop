/**
 * Plans and the daily/period application cap (`docs/SPEC.md` §11.2).
 *
 * Ported from Overture's `src/shared/plans.ts`: a desktop plan is a number of applications per period plus a
 * daily cap, and the owner plan is limited only by the owner's own setting. The two paid plans also carry the
 * price Stripe charges (all amounts in US dollars). The server is the only writer of the plan; the engine caches
 * what `GET /v1/me` returned.
 */

import { z } from "zod";

export const PLAN_KINDS = ["trial", "week", "month", "owner"] as const;

export const PlanKindSchema = z.enum(PLAN_KINDS);

export type PlanKind = z.infer<typeof PlanKindSchema>;

/** The plans a person can buy with Stripe Checkout. */
export const PAID_PLAN_KINDS = ["week", "month"] as const;

export const PaidPlanKindSchema = z.enum(PAID_PLAN_KINDS);

export type PaidPlanKind = z.infer<typeof PaidPlanKindSchema>;

/**
 * What one paid period costs, copied from Overture's public price list.
 *
 * The Stripe price ids are configuration, not price amounts: Stripe is the source of the charge and these
 * numbers are what the plan screens print (`PLAN_PRICES_USD` never decides an amount Stripe collects).
 */
export const PLAN_PRICES_USD = {
  month: 29.99,
  week: 9.99,
} as const satisfies Record<PaidPlanKind, number>;

/** No plan may allow more than this many applications in one day (§11.2). */
export const DAILY_APPLICATION_CAP = 10;

/** The trial's total allowance (§11.2). */
export const TRIAL_APPLICATIONS = 3;

/**
 * What one plan allows.
 *
 * `applications` and `periodDays` are null for the unlimited owner plan.
 * `dailyCap` is null when the cap comes from the owner's setting instead of the plan.
 */
export interface PlanLimits {
  applications: number | null;
  periodDays: number | null;
  dailyCap: number | null;
  /** Whether Settings may edit the daily limit for this plan. */
  dailyLimitEditable: boolean;
}

export const PLAN_LIMITS = {
  trial: {
    applications: TRIAL_APPLICATIONS,
    periodDays: null,
    dailyCap: DAILY_APPLICATION_CAP,
    dailyLimitEditable: true,
  },
  week: {
    applications: 50,
    periodDays: 7,
    dailyCap: DAILY_APPLICATION_CAP,
    dailyLimitEditable: true,
  },
  month: {
    applications: 250,
    periodDays: 30,
    dailyCap: DAILY_APPLICATION_CAP,
    dailyLimitEditable: true,
  },
  owner: {
    applications: null,
    periodDays: null,
    dailyCap: null,
    dailyLimitEditable: true,
  },
} as const satisfies Record<PlanKind, PlanLimits>;

/** The wire form of one plan's limits, shared by `GET /v1/me` and the cached `plan_cache` row. */
export const PlanLimitsSchema = z.object({
  applications: z.number().int().positive().nullable(),
  periodDays: z.number().int().positive().nullable(),
  dailyCap: z.number().int().positive().nullable(),
  dailyLimitEditable: z.boolean(),
});

/**
 * The limits of one plan.
 * @param kind The plan the account is on.
 * @returns Its limits.
 */
export function planLimits(kind: PlanKind): PlanLimits {
  return PLAN_LIMITS[kind];
}

/**
 * A human one-liner for the plan, used by Settings and the phone's plan row.
 * @param kind The plan the account is on.
 * @returns The plan name with its allowance.
 */
export function planSummaryText(kind: PlanKind): string {
  const limits = planLimits(kind);

  if (limits.applications === null) {
    return "Owner · unlimited applications";
  }

  if (limits.periodDays === null) {
    return `Trial · ${String(limits.applications)} applications in total`;
  }

  return `${kind === "week" ? "Weekly" : "Monthly"} · ${String(limits.applications)} applications per ${String(limits.periodDays)} days`;
}

/**
 * The daily cap actually in force, including the owner's own setting.
 * @param kind The plan.
 * @param ownerDailyLimit The Settings value, only meaningful for the owner plan; null means no limit.
 * @returns The cap, or null when the plan allows any number in a day.
 */
export function effectiveDailyCap(
  kind: PlanKind,
  ownerDailyLimit: number | null,
): number | null {
  const limits = planLimits(kind);

  if (limits.dailyCap !== null) {
    return limits.dailyCap;
  }

  return ownerDailyLimit;
}

/** What the account has used, as the server counts it. */
export interface QuotaUsage {
  plan: PlanKind;
  usedToday: number;
  usedPeriod: number;
  /** The owner's daily-limit setting; null or absent means unlimited. */
  ownerDailyLimit?: number | null;
}

/** One quota decision, shaped for the `POST /v1/quota/claim` response. */
export interface QuotaDecision {
  allowed: boolean;
  reason: "ok" | "daily_cap" | "period_cap";
  remainingToday: number | null;
  remainingPeriod: number | null;
}

function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Decides whether one more application may be claimed now.
 * @param usage The plan and the counts the server holds.
 * @returns The decision and what would remain after a successful claim.
 */
export function evaluateQuota(usage: QuotaUsage): QuotaDecision {
  const limits = planLimits(usage.plan);
  const usedToday = count(usage.usedToday);
  const usedPeriod = count(usage.usedPeriod);
  const cap = effectiveDailyCap(usage.plan, usage.ownerDailyLimit ?? null);
  const remainingToday = cap === null ? null : Math.max(cap - usedToday, 0);

  const remainingPeriod =
    limits.applications === null
      ? null
      : Math.max(limits.applications - usedPeriod, 0);

  if (remainingToday !== null && remainingToday === 0) {
    return {
      allowed: false,
      reason: "daily_cap",
      remainingToday,
      remainingPeriod,
    };
  }

  if (remainingPeriod !== null && remainingPeriod === 0) {
    return {
      allowed: false,
      reason: "period_cap",
      remainingToday,
      remainingPeriod,
    };
  }

  return { allowed: true, reason: "ok", remainingToday, remainingPeriod };
}

/**
 * The longest daily limit the user may set, never above the plan's cap (`§10.1`).
 * @param kind The plan.
 * @returns The editable maximum, or null when the owner plan is unlimited.
 */
export function maxEditableDailyLimit(kind: PlanKind): number | null {
  return effectiveDailyCap(kind, null);
}

/**
 * Reads a plan name from a request body or database row.
 * @param value The candidate value.
 * @returns The plan, or null when the value is not a plan.
 */
export function parsePlanKind(value: string): PlanKind | null {
  const parsed = PlanKindSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
}

/**
 * Whether a plan is one Stripe Checkout can sell.
 * @param kind The plan.
 * @returns True for `week` and `month`.
 */
export function isPaidPlan(kind: PlanKind): kind is PaidPlanKind {
  return kind === "week" || kind === "month";
}

/**
 * The dollars one paid period costs, or null for a plan Stripe does not sell.
 * @param kind The plan.
 * @returns The price in US dollars.
 */
export function planPriceUsd(kind: PlanKind): number | null {
  return isPaidPlan(kind) ? PLAN_PRICES_USD[kind] : null;
}

/**
 * Formats a dollar amount the way the plan screens print it: whole dollars stay whole, cents stay cents.
 * @param amount The price in US dollars.
 * @returns The formatted amount.
 */
export function formatUsd(amount: number): string {
  return Number.isInteger(amount)
    ? `$${String(amount)}`
    : `$${amount.toFixed(2)}`;
}
