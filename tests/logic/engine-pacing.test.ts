import { afterEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { events } from "@overture/shared/db/desktop-schema";

import {
  ATS_COOLDOWN_SECONDS,
  calendarDayKey,
  createPacingService,
  startOfLocalDay,
} from "../../engine/src/core/pacing.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const SubmitEventSchema = z.object({ at: z.string() });

const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

afterEach(() => {
  for (const created of harnesses.splice(0)) {
    created.close();
  }
});

describe("§10.1 company pacing", () => {
  test("allows one submit per company per calendar day", () => {
    const engine = harness();
    const at = new Date("2026-12-01T10:00:00.000Z");

    engine.pacing.recordSubmit({
      companyKey: "company_a",
      ats: "greenhouse",
      at,
    });

    const sameDay = engine.pacing.evaluate({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-01T18:00:00.000Z"),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(sameDay).toEqual({
      allowed: false,
      reason: "company_daily",
      retryAfterSeconds: null,
    });

    const nextDay = engine.pacing.evaluate({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-02T10:00:00.000Z"),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(nextDay.allowed).toBe(true);
  });

  test("allows three submits in a rolling seven days and refuses the fourth", () => {
    const engine = harness();

    for (const day of [2, 3, 4]) {
      engine.pacing.recordSubmit({
        companyKey: "company_b",
        ats: "greenhouse",
        at: new Date(`2026-12-0${String(day)}T10:00:00.000Z`),
      });
    }

    const fourth = engine.pacing.evaluate({
      companyKey: "company_b",
      ats: "greenhouse",
      at: new Date("2026-12-07T10:00:00.000Z"),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(fourth.reason).toBe("company_weekly");
  });
});

describe("§10.1 ATS cooldown", () => {
  test("requires 180 seconds between submits to one family", () => {
    const engine = harness();
    const first = new Date("2026-12-01T10:00:00.000Z");

    engine.pacing.recordSubmit({
      companyKey: "company_a",
      ats: "greenhouse",
      at: first,
    });

    const tooSoon = engine.pacing.evaluate({
      companyKey: "company_b",
      ats: "greenhouse",
      at: new Date(first.getTime() + 30_000),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(tooSoon.reason).toBe("ats_cooldown");
    expect(tooSoon.retryAfterSeconds).toBe(ATS_COOLDOWN_SECONDS - 30);

    const allowed = engine.pacing.evaluate({
      companyKey: "company_b",
      ats: "greenhouse",
      at: new Date(first.getTime() + (ATS_COOLDOWN_SECONDS + 1) * 1000),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(allowed.allowed).toBe(true);
  });
});

describe("§10.1 user daily limit", () => {
  test("counts every company against the user's own limit", () => {
    const engine = harness();
    const first = new Date("2026-12-01T10:00:00.000Z");

    engine.pacing.recordSubmit({
      companyKey: "company_a",
      ats: "greenhouse",
      at: first,
    });
    engine.pacing.recordSubmit({
      companyKey: "company_b",
      ats: "lever",
      at: new Date(first.getTime() + 200_000),
    });

    const third = engine.pacing.evaluate({
      companyKey: "company_c",
      ats: "ashby",
      at: new Date(first.getTime() + 400_000),
      timeZone: "UTC",
      dailyLimit: 2,
    });

    expect(third.reason).toBe("user_daily");
    expect(
      engine.pacing.submitsToday(new Date(first.getTime() + 400_000), "UTC"),
    ).toBe(2);

    const unlimited = engine.pacing.evaluate({
      companyKey: "company_c",
      ats: "ashby",
      at: new Date(first.getTime() + 400_000),
      timeZone: "UTC",
      dailyLimit: null,
    });

    expect(unlimited.allowed).toBe(true);
  });
});

describe("§10.1 the user's day boundary", () => {
  test("computes local midnight while storing UTC", () => {
    const at = new Date("2026-12-01T09:00:00.000Z");

    expect(calendarDayKey(at, "America/Los_Angeles")).toBe("2026-12-01");
    expect(startOfLocalDay(at, "America/Los_Angeles").toISOString()).toBe(
      "2026-12-01T08:00:00.000Z",
    );
    expect(
      calendarDayKey(
        new Date("2026-12-02T07:00:00.000Z"),
        "America/Los_Angeles",
      ),
    ).toBe("2026-12-01");
  });

  test("uses the local day, not the UTC day, for the company limit", () => {
    const engine = harness();

    engine.pacing.recordSubmit({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-01T09:00:00.000Z"),
    });

    const sameLocalDay = engine.pacing.evaluate({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-02T07:00:00.000Z"),
      timeZone: "America/Los_Angeles",
      dailyLimit: null,
    });

    expect(sameLocalDay.reason).toBe("company_daily");

    const nextLocalDay = engine.pacing.evaluate({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-02T09:00:00.000Z"),
      timeZone: "America/Los_Angeles",
      dailyLimit: null,
    });

    expect(nextLocalDay.allowed).toBe(true);
  });

  test("records UTC timestamps and the pacing rows the schema describes", () => {
    const engine = harness();

    engine.pacing.recordSubmit({
      companyKey: "company_a",
      ats: "greenhouse",
      at: new Date("2026-12-01T23:30:00.000-08:00"),
    });

    const rows = engine.database.db
      .select()
      .from(events)
      .where(eq(events.kind, "submit"))
      .all();

    const data = SubmitEventSchema.parse(JSON.parse(rows[0]?.data ?? "{}"));

    expect(data.at).toBe("2026-12-02T07:30:00.000Z");
    expect(
      engine.database.sqlite
        .query<{ scope: string; key: string; last_submit_at: string }, []>(
          "SELECT scope, key, last_submit_at FROM pacing ORDER BY scope",
        )
        .all(),
    ).toEqual([
      {
        scope: "ats",
        key: "greenhouse",
        last_submit_at: "2026-12-02T07:30:00.000Z",
      },
      {
        scope: "company",
        key: "company_a",
        last_submit_at: "2026-12-02T07:30:00.000Z",
      },
    ]);
  });
});

describe("§10.1 pacing service construction", () => {
  test("works against a bare database without any application rows", () => {
    const engine = harness();
    const pacing = createPacingService(engine.database);

    expect(
      pacing.evaluate({
        companyKey: "company_a",
        ats: "greenhouse",
        at: new Date("2026-12-01T10:00:00.000Z"),
        timeZone: "UTC",
        dailyLimit: 1,
      }).allowed,
    ).toBe(true);
  });
});
