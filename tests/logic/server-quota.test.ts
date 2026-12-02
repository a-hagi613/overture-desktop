import { describe, expect, test } from "bun:test";

import {
  decideClaim,
  planFromRow,
  usageWindow,
  utcDay,
  utcMonth,
} from "@overture/server/quota";

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

describe("§11.2 quota claims", () => {
  test("the trial allows three applications in total", () => {
    expect(
      decideClaim({
        plan: "trial",
        usedToday: 0,
        usedPeriod: 0,
        existing: null,
      }),
    ).toMatchObject({ allowed: true, counts: true, remainingToday: 9 });

    expect(
      decideClaim({
        plan: "trial",
        usedToday: 2,
        usedPeriod: 2,
        existing: null,
      }),
    ).toMatchObject({ allowed: true, counts: true, remainingToday: 7 });

    expect(
      decideClaim({
        plan: "trial",
        usedToday: 3,
        usedPeriod: 3,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "period_cap" });

    expect(
      decideClaim({
        plan: "trial",
        usedToday: 8,
        usedPeriod: 3,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "period_cap" });
  });

  test("the weekly plan allows 50 in 7 days and 10 a day", () => {
    expect(
      decideClaim({
        plan: "week",
        usedToday: 9,
        usedPeriod: 49,
        existing: null,
      }),
    ).toMatchObject({ allowed: true, remainingToday: 0 });

    expect(
      decideClaim({
        plan: "week",
        usedToday: 10,
        usedPeriod: 10,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "daily_cap" });

    expect(
      decideClaim({
        plan: "week",
        usedToday: 5,
        usedPeriod: 50,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "period_cap" });
  });

  test("the monthly plan allows 250 in 30 days and 10 a day", () => {
    expect(
      decideClaim({
        plan: "month",
        usedToday: 0,
        usedPeriod: 249,
        existing: null,
      }),
    ).toMatchObject({ allowed: true, remainingToday: 9 });

    expect(
      decideClaim({
        plan: "month",
        usedToday: 10,
        usedPeriod: 0,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "daily_cap" });

    expect(
      decideClaim({
        plan: "month",
        usedToday: 0,
        usedPeriod: 250,
        existing: null,
      }),
    ).toMatchObject({ allowed: false, reason: "period_cap" });
  });

  test("the owner plan is unlimited and has no remaining-today number", () => {
    expect(
      decideClaim({
        plan: "owner",
        usedToday: 500,
        usedPeriod: 5000,
        existing: null,
      }),
    ).toEqual({
      allowed: true,
      counts: true,
      reason: "ok",
      remainingToday: null,
    });
  });

  test("a repeated claim never double-counts and reports the same allowance", () => {
    const first = decideClaim({
      plan: "trial",
      usedToday: 0,
      usedPeriod: 0,
      existing: null,
    });

    expect(first).toMatchObject({
      allowed: true,
      counts: true,
      remainingToday: 9,
    });

    const repeated = decideClaim({
      plan: "trial",
      usedToday: 1,
      usedPeriod: 1,
      existing: "active",
    });

    expect(repeated).toEqual({
      allowed: true,
      counts: false,
      reason: "ok",
      remainingToday: 9,
    });
  });

  test("a released claim may be claimed again because nothing was submitted", () => {
    expect(
      decideClaim({
        plan: "trial",
        usedToday: 1,
        usedPeriod: 1,
        existing: "released",
      }),
    ).toMatchObject({ allowed: true, counts: true, remainingToday: 8 });
  });

  test("the period window is rolling days for week and month, all-time for trial", () => {
    expect(usageWindow("trial", NOW)).toEqual({
      day: "2026-12-01",
      sinceMs: null,
    });
    expect(usageWindow("week", NOW).sinceMs).toBe(NOW - 7 * 86_400_000);
    expect(usageWindow("month", NOW).sinceMs).toBe(NOW - 30 * 86_400_000);
    expect(usageWindow("owner", NOW)).toEqual({
      day: "2026-12-01",
      sinceMs: null,
    });
  });

  test("day and month use explicit UTC boundaries", () => {
    const lateUtc = Date.UTC(2026, 11, 1, 23, 59, 59);

    expect(utcDay(lateUtc)).toBe("2026-12-01");
    expect(utcMonth(lateUtc)).toBe("2026-12");
    expect(utcDay(Date.UTC(2027, 0, 1, 0, 0, 0))).toBe("2027-01-01");
  });

  test("a stored plan that is not one of the four is refused", () => {
    expect(planFromRow("month")).toBe("month");
    expect(planFromRow("owner")).toBe("owner");
    expect(planFromRow("platinum")).toBeNull();
    expect(planFromRow("")).toBeNull();
  });
});
