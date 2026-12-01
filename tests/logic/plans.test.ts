import { describe, expect, test } from "bun:test";

import {
  DAILY_APPLICATION_CAP,
  effectiveDailyCap,
  evaluateQuota,
  maxEditableDailyLimit,
  parsePlanKind,
  PlanKindSchema,
  planLimits,
  planSummaryText,
  TRIAL_APPLICATIONS,
} from "@overture/shared/plans";

describe("§11.2 plan table", () => {
  test("matches the spec exactly", () => {
    expect(planLimits("trial")).toMatchObject({
      applications: 3,
      periodDays: null,
      dailyCap: 10,
    });
    expect(planLimits("week")).toMatchObject({
      applications: 50,
      periodDays: 7,
      dailyCap: 10,
    });
    expect(planLimits("month")).toMatchObject({
      applications: 250,
      periodDays: 30,
      dailyCap: 10,
    });
    expect(planLimits("owner")).toMatchObject({
      applications: null,
      periodDays: null,
      dailyCap: null,
    });
    expect(TRIAL_APPLICATIONS).toBe(3);
    expect(DAILY_APPLICATION_CAP).toBe(10);
  });

  test("rejects a plan name it does not know", () => {
    expect(parsePlanKind("yearly")).toBeNull();
    expect(parsePlanKind("owner")).toBe("owner");
    expect(PlanKindSchema.safeParse("month").success).toBe(true);
    expect(PlanKindSchema.safeParse("free").success).toBe(false);
  });
});

describe("§11.2 quota decisions", () => {
  test("allows a claim under both caps", () => {
    expect(
      evaluateQuota({ plan: "week", usedToday: 2, usedPeriod: 10 }),
    ).toEqual({
      allowed: true,
      reason: "ok",
      remainingToday: 8,
      remainingPeriod: 40,
    });
  });

  test("stops at the daily cap", () => {
    expect(
      evaluateQuota({ plan: "month", usedToday: 10, usedPeriod: 10 }),
    ).toEqual({
      allowed: false,
      reason: "daily_cap",
      remainingToday: 0,
      remainingPeriod: 240,
    });
  });

  test("stops at the trial's total", () => {
    expect(
      evaluateQuota({ plan: "trial", usedToday: 1, usedPeriod: 3 }),
    ).toEqual({
      allowed: false,
      reason: "period_cap",
      remainingToday: 9,
      remainingPeriod: 0,
    });
  });

  test("stops at the weekly and monthly totals", () => {
    expect(
      evaluateQuota({ plan: "week", usedToday: 0, usedPeriod: 50 }).allowed,
    ).toBe(false);
    expect(
      evaluateQuota({ plan: "month", usedToday: 0, usedPeriod: 250 }).allowed,
    ).toBe(false);
  });

  test("the owner plan is unlimited unless the setting says otherwise", () => {
    expect(
      evaluateQuota({ plan: "owner", usedToday: 40, usedPeriod: 400 }),
    ).toEqual({
      allowed: true,
      reason: "ok",
      remainingToday: null,
      remainingPeriod: null,
    });
    expect(
      evaluateQuota({
        plan: "owner",
        usedToday: 4,
        usedPeriod: 40,
        ownerDailyLimit: 5,
      }).allowed,
    ).toBe(true);
    expect(
      evaluateQuota({
        plan: "owner",
        usedToday: 5,
        usedPeriod: 40,
        ownerDailyLimit: 5,
      }),
    ).toEqual({
      allowed: false,
      reason: "daily_cap",
      remainingToday: 0,
      remainingPeriod: null,
    });
  });

  test("counts negative or fractional usage as the whole applications used", () => {
    expect(
      evaluateQuota({ plan: "trial", usedToday: -3, usedPeriod: 1.8 }).allowed,
    ).toBe(true);
    expect(
      evaluateQuota({ plan: "trial", usedToday: -3, usedPeriod: 1.8 })
        .remainingPeriod,
    ).toBe(2);
  });

  test("no plan's daily cap can be raised above 10", () => {
    for (const plan of ["trial", "week", "month"] as const) {
      expect(effectiveDailyCap(plan, 99)).toBe(10);
      expect(maxEditableDailyLimit(plan)).toBe(10);
    }

    expect(effectiveDailyCap("owner", null)).toBeNull();
  });

  test("summarises a plan in one line", () => {
    expect(planSummaryText("trial")).toContain("3 applications in total");
    expect(planSummaryText("week")).toContain("50 applications per 7 days");
    expect(planSummaryText("month")).toContain("250 applications per 30 days");
    expect(planSummaryText("owner")).toContain("unlimited");
  });
});
