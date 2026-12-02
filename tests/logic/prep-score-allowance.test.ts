/**
 * The daily scoring cap (`docs/SPEC.md` §8 step 6, issue #65).
 *
 * Only the first N ready cards of a day may be scored (Settings, default 10). The rest keep a null score and stay
 * in the queue, and a later day scores them again. The count is persisted, so a restart does not double the day.
 */

import { afterEach, describe, expect, test } from "bun:test";

import type { AiClient } from "@overture/engine/ai/client";
import { upsertFact } from "@overture/engine/core/facts";
import type { FormReader } from "@overture/engine/prep/form";
import type { HttpSend } from "@overture/engine/prep/http";
import { createPrepService } from "@overture/engine/prep/prep-service";
import { createScoreAllowance } from "@overture/engine/prep/score-allowance";
import { scoreCards } from "@overture/engine/prep/score";
import type { ScoreJobInput } from "@overture/engine/prep/score";

import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

const SCORE_REPLY = JSON.stringify({
  blockers: [],
  level: 20,
  logistics: 10,
  reasons: ["A concrete reason from the posting.", "A second reason."],
  role_fit: 40,
  skills: 30,
});

const candidate = {
  resume: "Five years as a backend engineer building Go and Postgres services.",
  targets: "roles: Backend; places: Ottawa, Remote",
};

function job(id: string): ScoreJobInput {
  return {
    company: "Example Logistics",
    description: "Build Go services on Postgres.",
    id,
    location: "Ottawa, Canada",
    title: "Senior Backend Engineer",
  };
}

interface CountingClient {
  ai: AiClient;
  calls: () => number;
}

function countingClient(replies: readonly string[]): CountingClient {
  let index = 0;
  let calls = 0;

  return {
    ai: {
      batch: async () => await Promise.resolve({ id: null, status: "ended" }),
      batchResults: async () => await Promise.resolve([]),
      message: async () => {
        calls += 1;

        const text = replies[index] ?? "";

        index += 1;

        return await Promise.resolve({
          model: "claude-haiku-5-5",
          text,
          tokensIn: 10,
          tokensOut: 10,
        });
      },
      pauseState: () => ({ paused: false, reason: null }),
      resume: () => undefined,
    },
    calls: () => calls,
  };
}

function simpleReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        kind: "questions",
        plan: {
          fields: [
            {
              fieldId: "name",
              fieldName: "name",
              fieldType: "text",
              label: "Full name",
              options: [],
              position: 0,
              required: true,
            },
            {
              fieldId: "email",
              fieldName: "email",
              fieldType: "email",
              label: "Email",
              options: [],
              position: 1,
              required: true,
            },
          ],
          readPath: "greenhouse_questions_api",
        },
      }),
  };
}

function letterReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        kind: "questions",
        plan: {
          fields: [
            {
              fieldId: "name",
              fieldName: "name",
              fieldType: "text",
              label: "Full name",
              options: [],
              position: 0,
              required: true,
            },
            {
              fieldId: "cover_letter",
              fieldName: "cover_letter",
              fieldType: "textarea",
              label: "Cover Letter",
              options: [],
              position: 1,
              required: false,
            },
          ],
          readPath: "greenhouse_questions_api",
        },
      }),
  };
}

const livePage: HttpSend = async () =>
  await Promise.resolve(
    new Response('<form id="application_form"></form>', { status: 200 }),
  );

function saveFact(engine: EngineHarness, key: string, value: string): void {
  upsertFact(
    { clock: engine.clock, database: engine.database, vault: engine.vault },
    { at: engine.clock.now().toISOString(), key, source: "user", value },
  );
}

function prepService(
  engine: EngineHarness,
  ai: AiClient,
  reader: FormReader = simpleReader(),
) {
  return createPrepService({
    ai,
    applications: engine.applications,
    clock: engine.clock,
    database: engine.database,
    reader,
    send: livePage,
    store: engine.store,
    vault: engine.vault,
  });
}

describe("§8 step 6: the daily scoring cap", () => {
  test("claiming a score slot is persisted for the day and resets the next day", () => {
    const engine = harness();

    const allowance = createScoreAllowance({
      clock: engine.clock,
      database: engine.database,
      limit: () => 2,
    });

    expect(allowance.claim()).toBe(true);
    expect(allowance.claim()).toBe(true);
    expect(allowance.claim()).toBe(false);

    // A restart reads the same persisted day rather than starting over.
    const restarted = createScoreAllowance({
      clock: engine.clock,
      database: engine.database,
      limit: () => 2,
    });

    expect(restarted.claim()).toBe(false);

    engine.clock.set("2026-12-02T00:00:01.000Z");

    const tomorrow = createScoreAllowance({
      clock: engine.clock,
      database: engine.database,
      limit: () => 2,
    });

    expect(tomorrow.claim()).toBe(true);
  });

  test("scoreCards stops asking for cards once the day's slots are claimed", async () => {
    const counted = countingClient([SCORE_REPLY, SCORE_REPLY, SCORE_REPLY]);
    let claimed = 0;

    const scores = await scoreCards({
      ai: counted.ai,
      candidate,
      claim: () => {
        if (claimed >= 2) {
          return false;
        }

        claimed += 1;

        return true;
      },
      jobs: [job("a"), job("b"), job("c")],
    });

    expect(counted.calls()).toBe(2);
    expect(scores.size).toBe(2);
  });

  test("prep builds every card, scores only the day's allowance, and scores again tomorrow", async () => {
    const engine = harness();

    saveFact(engine, "legal_name", "Jordan Avery");
    saveFact(engine, "email", "jordan@example.test");

    engine.store.putSettings({
      ...engine.store.getSettings(),
      scoreDailyLimit: 1,
    });

    engine.seedJob({ firstSeenAt: "2026-12-01T09:00:00.000Z" });
    engine.seedJob({ firstSeenAt: "2026-12-01T10:00:00.000Z" });

    const prep = prepService(engine, countingClient([SCORE_REPLY]).ai);

    expect(await prep.prepareNext()).toBe("ready");
    expect(await prep.prepareNext()).toBe("ready");

    const cards = engine.applications.list();

    expect(cards).toHaveLength(2);
    expect(cards.filter((card) => card.score !== null)).toHaveLength(1);
    expect(cards.filter((card) => card.score === null)).toHaveLength(1);

    // The same day, a fresh service (a restart) may not score the other card.
    const restarted = prepService(engine, countingClient([SCORE_REPLY]).ai);

    expect(await restarted.scoreUnscored()).toBe(0);

    // The next day has a fresh allowance and grades the card left unscored.
    engine.clock.set("2026-12-02T00:00:01.000Z");

    const tomorrow = prepService(engine, countingClient([SCORE_REPLY]).ai);

    expect(await tomorrow.scoreUnscored()).toBe(1);
    expect(
      engine.applications.list().filter((card) => card.score !== null),
    ).toHaveLength(2);
  });

  test("a paused cap still builds the card, with no score and no letter", async () => {
    const engine = harness();

    saveFact(engine, "legal_name", "Jordan Avery");

    engine.seedJob();

    const paused: AiClient = {
      ...countingClient([]).ai,
      message: async () => {
        await Promise.resolve();

        throw new Error("the AI testing cap is reached");
      },
      pauseState: () => ({ paused: true, reason: "testing_cap" }),
    };

    expect(
      await prepService(engine, paused, letterReader()).prepareNext(),
    ).toBe("ready");

    const [card] = engine.applications.list();

    expect(card?.score).toBeNull();

    const detail = engine.applications.detail(card?.id ?? "");

    expect(detail.state).toBe("ready");
    expect(detail.documents).toHaveLength(0);
  });
});
