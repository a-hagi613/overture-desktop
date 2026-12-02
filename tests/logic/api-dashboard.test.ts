/**
 * The Home dashboard route (`docs/SPEC.md` §9, issue #203).
 *
 * These tests seed the real engine database through the shared fixtures, start the real loopback server and read
 * `GET /api/v1/dashboard`. They cover a fresh install, a typical account, a limit that is spent, a non-UTC time
 * zone, and the statement count the read model spends.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { DashboardResponseSchema } from "@overture/shared/api";

import { dashboardOf } from "../../engine/src/api/dashboard.ts";
import { markOnboarding } from "../../engine/src/api/onboarding.ts";
import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const TOKEN = "dashboard-token-0123456789-abcdefghijklmnopqrstuvwxyz";

/** A Thursday; the dashboard's local day and its chart end here. */
const NOW = "2026-12-03T18:00:00.000Z";

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

function harness(options: { timeZone?: string } = {}): EngineHarness {
  const created = createHarness({ now: NOW, ...options });

  harnesses.push(created);

  return created;
}

function serverFor(engine: EngineHarness): EngineServerHandle {
  const server = startEngineServer({
    applications: engine.applications,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  servers.push(server);

  return server;
}

async function dashboard(
  engine: EngineHarness,
): Promise<ReturnType<typeof DashboardResponseSchema.parse>> {
  const server = serverFor(engine);

  const response = await fetch(`${server.url}/api/v1/dashboard`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });

  expect(response.status).toBe(200);

  return DashboardResponseSchema.parse(await response.json());
}

/** Finishes onboarding the way the real flow does: four flags and one saved profile.
 * @param engine The test harness to mark.
 */
function finishOnboarding(engine: EngineHarness): void {
  markOnboarding(
    { clock: engine.clock, database: engine.database },
    {
      gapsDone: true,
      planChosen: true,
      resumeUploaded: true,
      signedIn: true,
    },
  );
  engine.store.putSearchProfiles([
    {
      active: true,
      backfillDays: 7,
      excludedEmployers: [],
      id: "profile_1",
      places: [],
      titles: ["Backend engineer"],
      workModes: [],
    },
  ]);
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

describe("GET /api/v1/dashboard", () => {
  test("a fresh install says which onboarding steps are left and that nothing is sending", async () => {
    const body = await dashboard(harness());

    expect(body.now).toBe(NOW);
    expect(body.setup.readyToSend).toBe(false);
    expect(body.setup.missing).toEqual([
      "sign-in",
      "resume",
      "gaps",
      "preferences",
      "plan",
    ]);
    expect(body.sending).toEqual({ pauseReason: "setup", running: false });
    expect(body.today).toEqual({
      confirmed: 0,
      dailyCap: 10,
      inProgress: 0,
      needsYou: 0,
      ready: 0,
      remaining: 10,
      sent: 0,
    });
  });

  test("every range carries one local day per day it covers, even with no history", async () => {
    const body = await dashboard(harness());

    expect(body.ranges["7D"].days).toBe(7);
    expect(body.ranges["7D"].points).toHaveLength(7);
    expect(body.ranges["30D"].points).toHaveLength(30);
    expect(body.ranges["90D"].points).toHaveLength(90);

    const last7 = body.ranges["7D"].points.at(-1);

    expect(last7).toEqual({ confirmed: 0, day: "2026-12-03", sent: 0 });
    expect(body.ranges["7D"].points[0]?.day).toBe("2026-11-27");
    expect(body.ranges["90D"].points[0]?.day).toBe("2026-09-05");
  });

  test("counts today's sends and confirmations from the applications table", async () => {
    const engine = harness();

    finishOnboarding(engine);

    engine.seed({
      state: "submitted",
      submittedAt: "2026-12-03T09:00:00.000Z",
      stateChangedAt: "2026-12-03T09:00:00.000Z",
    });
    engine.seed({
      state: "submitted",
      submittedAt: "2026-12-03T15:30:00.000Z",
      stateChangedAt: "2026-12-03T15:30:00.000Z",
    });
    engine.seed({
      state: "confirmed",
      submittedAt: "2026-12-02T14:00:00.000Z",
      stateChangedAt: "2026-12-03T11:00:00.000Z",
    });
    engine.seed({ state: "ready", stateChangedAt: "2026-12-03T08:00:00.000Z" });
    engine.seed({
      state: "needs_you",
      stateChangedAt: "2026-12-03T08:05:00.000Z",
    });
    engine.seed({
      state: "approved",
      stateChangedAt: "2026-12-03T08:10:00.000Z",
    });

    const body = await dashboard(engine);

    expect(body.setup).toEqual({ missing: [], readyToSend: true });
    expect(body.sending).toEqual({ pauseReason: null, running: true });
    expect(body.today).toEqual({
      confirmed: 1,
      dailyCap: 10,
      inProgress: 1,
      needsYou: 1,
      ready: 1,
      remaining: 8,
      sent: 2,
    });
  });

  test("the chart counts history per day, and the wider ranges include the shorter ones", async () => {
    const engine = harness();

    finishOnboarding(engine);

    engine.seed({
      state: "confirmed",
      submittedAt: "2026-12-01T14:00:00.000Z",
      stateChangedAt: "2026-12-02T09:00:00.000Z",
    });
    engine.seed({
      state: "submitted",
      submittedAt: "2026-11-20T10:00:00.000Z",
      stateChangedAt: "2026-11-20T10:00:00.000Z",
    });
    engine.seed({
      state: "submitted",
      submittedAt: "2026-09-10T10:00:00.000Z",
      stateChangedAt: "2026-09-10T10:00:00.000Z",
    });
    engine.seed({
      state: "rejected",
      submittedAt: "2026-08-01T10:00:00.000Z",
      stateChangedAt: "2026-08-02T10:00:00.000Z",
    });

    const body = await dashboard(engine);

    const seven = new Map(
      body.ranges["7D"].points.map((point) => [point.day, point]),
    );

    const thirty = new Map(
      body.ranges["30D"].points.map((point) => [point.day, point]),
    );

    const ninety = new Map(
      body.ranges["90D"].points.map((point) => [point.day, point]),
    );

    expect(seven.get("2026-12-01")).toEqual({
      confirmed: 0,
      day: "2026-12-01",
      sent: 1,
    });
    expect(seven.get("2026-12-02")?.confirmed).toBe(1);
    expect(thirty.get("2026-11-20")?.sent).toBe(1);
    expect(ninety.get("2026-09-10")?.sent).toBe(1);
    // 1 August is older than the widest range, so it never appears.
    expect(
      body.ranges["90D"].points.some((point) => point.day === "2026-08-01"),
    ).toBe(false);
  });

  test("buckets the days in the user's own zone, not UTC", async () => {
    const engine = harness({ timeZone: "America/Los_Angeles" });

    finishOnboarding(engine);

    // 02:00 UTC on 1 December is still 30 November in Los Angeles.
    engine.seed({
      state: "submitted",
      submittedAt: "2026-12-01T02:00:00.000Z",
      stateChangedAt: "2026-12-01T02:00:00.000Z",
    });

    const body = await dashboard(engine);

    expect(body.timeZone).toBe("America/Los_Angeles");
    expect(body.today.sent).toBe(0);
    expect(
      body.ranges["7D"].points.find((point) => point.day === "2026-11-30")
        ?.sent,
    ).toBe(1);
  });

  test("pauses with a plain reason when today's limit is spent, and off means no cap", async () => {
    const engine = harness();

    finishOnboarding(engine);
    engine.store.putSettings({
      ...engine.store.getSettings(),
      dailyLimit: 2,
      dailyLimitEnabled: true,
    });
    engine.seed({
      state: "submitted",
      submittedAt: "2026-12-03T09:00:00.000Z",
    });
    engine.seed({
      state: "submitted",
      submittedAt: "2026-12-03T10:00:00.000Z",
    });

    const capped = await dashboard(engine);

    expect(capped.sending).toEqual({
      pauseReason: "daily_limit",
      running: false,
    });
    expect(capped.today.dailyCap).toBe(2);
    expect(capped.today.remaining).toBe(0);

    engine.store.putSettings({
      ...engine.store.getSettings(),
      dailyLimitEnabled: false,
    });

    const uncapped = await dashboard(engine);

    expect(uncapped.sending).toEqual({ pauseReason: null, running: true });
    expect(uncapped.today.dailyCap).toBeNull();
    expect(uncapped.today.remaining).toBeNull();
  });

  test("reads the dashboard in four or fewer statements, and only the applications table is scanned", () => {
    const engine = harness();

    finishOnboarding(engine);

    for (let index = 0; index < 500; index += 1) {
      engine.seed({
        state: index % 3 === 0 ? "ready" : "submitted",
        submittedAt:
          index % 3 === 0
            ? null
            : new Date(Date.UTC(2026, 8, 1) + index * 3_600_000).toISOString(),
        stateChangedAt: new Date(
          Date.UTC(2026, 8, 1) + index * 3_600_000,
        ).toISOString(),
      });
    }

    let statements = 0;

    const original = engine.database.sqlite.prepare.bind(
      engine.database.sqlite,
    );

    engine.database.sqlite.prepare = (sql: string) => {
      statements += 1;

      return original(sql);
    };

    const body = dashboardOf(engine);

    expect(body.today.ready).toBe(167);
    expect(statements).toBe(4);

    const plan = engine.database.sqlite
      .query<{ detail: string }, []>(
        "explain query plan select state, submitted_at, state_changed_at from applications",
      )
      .all()
      .map((row) => row.detail);

    expect(plan.join(" ")).toContain("SCAN applications");
  });
});
