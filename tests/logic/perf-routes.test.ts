/**
 * The engine's performance guard (`docs/SPEC.md` §20, issue #68).
 *
 * It opens the same seeded database as the performance report — 500 jobs and 100 cards, no AI — starts the real
 * loopback server, and refuses a route that becomes dramatically slower or heavier. The budgets are deliberately
 * generous: they are not a benchmark, only a tripwire for a lost index, a returning N+1 or a payload that starts
 * carrying the whole database.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";

import { ApplicationSummarySchema } from "@overture/shared/api";

import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createPerfHarness } from "../../scripts/perf-seed.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const TOKEN = "perf-guard-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const WARMUPS = 3;
const SAMPLES = 12;

/** Route budgets: median milliseconds, p95 milliseconds, and the largest payload it may return. */
interface Budget {
  path: string;
  medianMs: number;
  p95Ms: number;
  bytes: number;
}

const BUDGETS: readonly Budget[] = [
  {
    path: "/api/v1/applications",
    medianMs: 25,
    p95Ms: 120,
    bytes: 40 * 1024,
  },
  {
    path: "/api/v1/applications?state=ready",
    medianMs: 25,
    p95Ms: 120,
    bytes: 24 * 1024,
  },
  {
    path: "/api/v1/applications?state=needs_you",
    medianMs: 20,
    p95Ms: 120,
    bytes: 8 * 1024,
  },
  {
    path: "/api/v1/today",
    medianMs: 25,
    p95Ms: 120,
    bytes: 1024,
  },
  {
    path: "/api/v1/health",
    medianMs: 20,
    p95Ms: 120,
    bytes: 1024,
  },
];

let harness: EngineHarness | null = null;
let server: EngineServerHandle | null = null;

afterEach(async () => {
  await server?.stop();
  server = null;
  harness?.close();
  harness = null;
});

function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.min(
    sorted.length - 1,
    Math.ceil(sorted.length * fraction) - 1,
  );

  return sorted[Math.max(index, 0)] ?? 0;
}

async function timeRoute(
  path: string,
): Promise<{ milliseconds: number[]; bytes: number }> {
  const running = server;

  if (running === null) {
    throw new Error("the server is not running");
  }

  await Promise.all(
    Array.from({ length: WARMUPS }, async () => {
      await fetch(`${running.url}${path}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
    }),
  );

  const milliseconds: number[] = [];
  let bytes = 0;

  const sample = async (index: number): Promise<void> => {
    if (index >= SAMPLES) {
      return;
    }

    const started = performance.now();

    const response = await fetch(`${running.url}${path}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    const body = await response.arrayBuffer();

    milliseconds.push(performance.now() - started);
    bytes = body.byteLength;

    expect(response.status).toBe(200);

    await sample(index + 1);
  };

  await sample(0);

  return { milliseconds, bytes };
}

describe("§20 engine route performance on the seeded database", () => {
  test("the post-onboarding routes stay under their generous latency and payload budgets", async () => {
    harness = createPerfHarness();
    server = startEngineServer({
      database: harness.database,
      applications: harness.applications,
      store: harness.store,
      health: harness.health,
      logger: harness.logger,
      clock: harness.clock,
      version: "0.1.0",
      security: { token: TOKEN, allowedOrigins: [] },
      bus: harness.bus,
      vault: harness.vault,
    });

    const all = await fetch(`${server.url}/api/v1/applications`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    const summaries = z.array(ApplicationSummarySchema).parse(await all.json());

    expect(summaries).toHaveLength(100);

    const runBudget = async (index: number): Promise<void> => {
      const budget = BUDGETS[index];

      if (budget === undefined) {
        return;
      }

      const { milliseconds, bytes } = await timeRoute(budget.path);
      const sorted = milliseconds.toSorted((left, right) => left - right);
      const median = percentile(sorted, 0.5);
      const p95 = percentile(sorted, 0.95);

      expect(
        median,
        `${budget.path} median ${median.toFixed(2)} ms exceeds ${String(budget.medianMs)} ms`,
      ).toBeLessThan(budget.medianMs);

      expect(
        p95,
        `${budget.path} p95 ${p95.toFixed(2)} ms exceeds ${String(budget.p95Ms)} ms`,
      ).toBeLessThan(budget.p95Ms);

      expect(
        bytes,
        `${budget.path} returned ${String(bytes)} bytes, over ${String(budget.bytes)}`,
      ).toBeLessThanOrEqual(budget.bytes);

      await runBudget(index + 1);
    };

    await runBudget(0);
  });

  test("a card's detail keeps its answers, documents and flags in a small payload", async () => {
    harness = createPerfHarness();
    server = startEngineServer({
      database: harness.database,
      applications: harness.applications,
      store: harness.store,
      health: harness.health,
      logger: harness.logger,
      clock: harness.clock,
      version: "0.1.0",
      security: { token: TOKEN, allowedOrigins: [] },
      bus: harness.bus,
      vault: harness.vault,
    });

    const ready = harness.applications.list("ready");
    const id = ready[0]?.id ?? "";

    expect(id).not.toBe("");

    const { milliseconds, bytes } = await timeRoute(
      `/api/v1/applications/${id}`,
    );

    const sorted = milliseconds.toSorted((left, right) => left - right);

    expect(percentile(sorted, 0.5)).toBeLessThan(25);
    expect(percentile(sorted, 0.95)).toBeLessThan(120);
    expect(bytes).toBeLessThanOrEqual(8 * 1024);
  });

  test("the list and detail routes run a bounded number of statements, not one per card", () => {
    harness = createPerfHarness();

    const { sqlite } = harness.database;

    const original = sqlite.prepare.bind(sqlite);
    let statements = 0;

    sqlite.prepare = (sql: string) => {
      statements += 1;

      return original(sql);
    };

    const summaries = harness.applications.list();
    const listStatements = statements;
    const id = summaries[0]?.id ?? "";

    expect(summaries).toHaveLength(100);
    expect(listStatements).toBe(1);

    statements = 0;
    harness.applications.detail(id);

    // One join for the summary, then answers, documents and the combined timeline/flags scan.
    expect(statements).toBe(4);
  });
});
