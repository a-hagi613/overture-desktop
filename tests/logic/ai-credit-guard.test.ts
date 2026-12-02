/**
 * The engine's local AI credit guard (`docs/SPEC.md` §11.3, issue #65).
 *
 * While the owner's Anthropic credit is nearly spent, every call — direct development key or server
 * pass-through — is counted against a persistent daily call cap and a monthly estimated cost cap. A cap pauses AI
 * work exactly like the server's `429`, and the counters survive a restart but reset with the day and the month.
 */

import { describe, expect, test } from "bun:test";

import {
  AiBudgetExhaustedError,
  createAiClient,
} from "@overture/engine/ai/client";
import type { AiSend } from "@overture/engine/ai/client";
import {
  AI_DAILY_CALL_LIMIT_ENV,
  AI_MONTHLY_COST_MICROS_ENV,
  aiLimitsFromEnvironment,
} from "@overture/engine/ai/config";
import { estimateCallMicros } from "@overture/engine/ai/cost";
import {
  createAiCallBudget,
  DEFAULT_AI_DAILY_CALL_LIMIT,
  DEFAULT_AI_MONTHLY_COST_MICROS,
} from "@overture/engine/ai/ledger";
import type {
  AiCallLimits,
  AiUsage,
  AiUsageStore,
} from "@overture/engine/ai/ledger";
import { createHealthService } from "@overture/engine/obs/health";
import { HealthResponseSchema } from "@overture/shared/api";

import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

const REQUEST = { purpose: "interactive" as const, maxTokens: 10, user: "x" };

interface RecordedCall {
  url: string;
}

interface Recorder {
  calls: RecordedCall[];
  send: AiSend;
}

interface MemoryUsageStore extends AiUsageStore {
  saved: () => AiUsage | null;
}

function recorder(): Recorder {
  const calls: RecordedCall[] = [];

  const send: AiSend = async (input) => {
    await Promise.resolve();

    calls.push({ url: input });

    return Response.json({
      content: [{ text: "hello", type: "text" }],
      model: "claude-haiku-5-5",
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  };

  return { calls, send };
}

function memoryStore(): MemoryUsageStore {
  let value: AiUsage | null = null;

  return {
    read: () => value,
    saved: () => value,
    write: (usage) => {
      value = usage;
    },
  };
}

function clientWith(input: {
  budget: ReturnType<typeof createAiCallBudget>;
  direct?: { apiKey: string } | null;
  send: AiSend;
}) {
  return createAiClient({
    budget: input.budget,
    deviceToken: () => "device-token",
    direct: input.direct ?? null,
    send: input.send,
    serverUrl: "https://app.example.test",
  });
}

async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }

    return new Error("a non-error value was thrown");
  }

  throw new Error("the call was expected to fail and did not");
}

function budget(
  store: AiUsageStore,
  limits: AiCallLimits,
  now: () => Date,
): ReturnType<typeof createAiCallBudget> {
  return createAiCallBudget({ limits, now, store });
}

describe("§11.3 the local AI credit guard", () => {
  test("stops calls after the daily cap, persists across a restart and resets the next day", async () => {
    const store = memoryStore();
    const recorded = recorder();
    let at = new Date("2026-12-02T10:00:00.000Z");

    const limits: AiCallLimits = {
      dailyCalls: 2,
      monthlyCostMicros: 1_000_000,
    };

    const first = clientWith({
      budget: budget(store, limits, () => at),
      send: recorded.send,
    });

    await first.message(REQUEST);
    await first.message(REQUEST);

    const refused = await failureOf(first.message(REQUEST));

    expect(refused).toBeInstanceOf(AiBudgetExhaustedError);
    expect(first.pauseState()).toEqual({ paused: true, reason: "testing_cap" });
    expect(recorded.calls).toHaveLength(2);

    // A new client over the same persisted counters still refuses, with no request sent.
    const restarted = clientWith({
      budget: budget(store, limits, () => at),
      send: recorded.send,
    });

    expect(await failureOf(restarted.message(REQUEST))).toBeInstanceOf(
      AiBudgetExhaustedError,
    );
    expect(recorded.calls).toHaveLength(2);

    // The next UTC day starts a fresh count.
    at = new Date("2026-12-03T00:00:01.000Z");

    const tomorrow = clientWith({
      budget: budget(store, limits, () => at),
      send: recorded.send,
    });

    await tomorrow.message(REQUEST);

    expect(recorded.calls).toHaveLength(3);
    expect(store.saved()?.callsToday).toBe(1);
  });

  test("stops calls when the month's estimated cost cap is reached, and resets next month", async () => {
    const store = memoryStore();
    const recorded = recorder();
    const estimate = estimateCallMicros(REQUEST);
    let at = new Date("2026-12-02T10:00:00.000Z");

    const limits: AiCallLimits = {
      dailyCalls: 100,
      monthlyCostMicros: estimate,
    };

    const client = clientWith({
      budget: budget(store, limits, () => at),
      send: recorded.send,
    });

    await client.message(REQUEST);

    expect(await failureOf(client.message(REQUEST))).toBeInstanceOf(
      AiBudgetExhaustedError,
    );
    expect(recorded.calls).toHaveLength(1);
    expect(store.saved()?.costMicrosThisMonth).toBe(estimate);
    expect(store.saved()?.costMicrosThisMonth).toBeGreaterThan(0);

    at = new Date("2027-01-01T00:00:01.000Z");

    const nextMonth = clientWith({
      budget: budget(store, limits, () => at),
      send: recorded.send,
    });

    await nextMonth.message(REQUEST);

    expect(recorded.calls).toHaveLength(2);
    expect(store.saved()?.costMicrosThisMonth).toBe(estimate);
  });

  test("also caps the direct development key, never only the pass-through", async () => {
    const store = memoryStore();
    const recorded = recorder();
    const at = new Date("2026-12-02T10:00:00.000Z");

    const client = clientWith({
      budget: budget(
        store,
        { dailyCalls: 1, monthlyCostMicros: 1_000_000 },
        () => at,
      ),
      direct: { apiKey: "sk-test" },
      send: recorded.send,
    });

    await client.message(REQUEST);

    expect(await failureOf(client.message(REQUEST))).toBeInstanceOf(
      AiBudgetExhaustedError,
    );
    expect(recorded.calls).toHaveLength(1);
    expect(recorded.calls[0]?.url).toBe(
      "https://api.anthropic.com/v1/messages",
    );
    expect(client.pauseState()).toEqual({
      paused: true,
      reason: "testing_cap",
    });
  });

  test("resume() clears the pause but a cap that is still reached stops the next call again", async () => {
    const store = memoryStore();
    const recorded = recorder();
    const at = new Date("2026-12-02T10:00:00.000Z");

    const client = clientWith({
      budget: budget(
        store,
        { dailyCalls: 1, monthlyCostMicros: 1_000_000 },
        () => at,
      ),
      send: recorded.send,
    });

    await client.message(REQUEST);

    expect(await failureOf(client.message(REQUEST))).toBeInstanceOf(
      AiBudgetExhaustedError,
    );

    client.resume();

    expect(client.pauseState()).toEqual({ paused: false, reason: null });
    expect(await failureOf(client.message(REQUEST))).toBeInstanceOf(
      AiBudgetExhaustedError,
    );
    expect(recorded.calls).toHaveLength(1);
  });

  test("reads the dev-only overrides, but never in a production build", () => {
    expect(DEFAULT_AI_DAILY_CALL_LIMIT).toBe(40);
    expect(DEFAULT_AI_MONTHLY_COST_MICROS).toBe(3_000_000);

    expect(aiLimitsFromEnvironment({})).toEqual({
      dailyCalls: DEFAULT_AI_DAILY_CALL_LIMIT,
      monthlyCostMicros: DEFAULT_AI_MONTHLY_COST_MICROS,
    });

    expect(
      aiLimitsFromEnvironment({
        NODE_ENV: "test",
        [AI_DAILY_CALL_LIMIT_ENV]: "2",
        [AI_MONTHLY_COST_MICROS_ENV]: "1000",
      }),
    ).toEqual({ dailyCalls: 2, monthlyCostMicros: 1000 });

    expect(
      aiLimitsFromEnvironment({
        NODE_ENV: "production",
        [AI_DAILY_CALL_LIMIT_ENV]: "2",
        [AI_MONTHLY_COST_MICROS_ENV]: "1000",
      }),
    ).toEqual({
      dailyCalls: DEFAULT_AI_DAILY_CALL_LIMIT,
      monthlyCostMicros: DEFAULT_AI_MONTHLY_COST_MICROS,
    });
  });

  test("Health reports the testing cap so the screen can say why AI paused", () => {
    const engine = harness();

    const health = createHealthService({
      aiStatus: () => "paused_testing_cap",
      clock: engine.clock,
      version: "0.1.0",
    });

    const response = HealthResponseSchema.parse(
      health.response(engine.database.sqlite),
    );

    expect(response.aiStatus).toBe("paused_testing_cap");
  });
});
