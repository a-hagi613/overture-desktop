/**
 * The P4 prep seam wired to the P8 Greenhouse HTTP reader (`docs/SPEC.md` §8).
 *
 * A discovered Greenhouse job is read from the board's question API, planned from confirmed facts and stored as a
 * `ready` card with its answers; a form that cannot be read becomes `needs_you`, never lost.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { createPrepService } from "@overture/engine/prep/prep-service";
import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { upsertFact } from "@overture/engine/core/facts";
import type { FormReader } from "@overture/engine/prep/form";
import type { HttpSend } from "@overture/engine/prep/http";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

function reader(): FormReader {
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

describe("prepare one Greenhouse application", () => {
  test("turns a discovered job into a ready card with stored answers", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "discovered" });

    harnesses.push(engine);

    saveFact(engine, "legal_name", "Ada Lovelace");
    saveFact(engine, "email", "ada@example.test");

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: reader(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("ready");

    const detail = engine.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("ready");
    expect(detail.answers.map((answer) => answer.label)).toContain("Full name");
    expect(
      detail.answers.find((answer) => answer.label === "Full name")?.value,
    ).toBe("Ada Lovelace");
  });

  test("leaves the job alone when the reader cannot see the form", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "discovered" });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: {
        read: async () =>
          await Promise.resolve({
            detail: "the board answered 500",
            kind: "unavailable",
          }),
      },
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("needs_you");
    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "needs_you",
    );
  });

  test("skips an application that is not in discovery", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "ready" });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: reader(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("skipped");
  });

  test("sends the saved roles, places and work modes with the score request", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "discovered" });
    const calls: AiCallRequest[] = [];

    harnesses.push(engine);

    saveFact(engine, "legal_name", "Ada Lovelace");
    saveFact(engine, "email", "ada@example.test");

    engine.store.putSearchProfiles([
      {
        active: true,
        backfillDays: 7,
        excludedEmployers: [],
        id: "default",
        places: ["city:de:berlin"],
        titles: ["Backend Engineer"],
        workModes: ["remote"],
      },
    ]);

    const ai: AiClient = {
      batch: async () => await Promise.resolve({ id: null, status: "ended" }),
      batchResults: async () => await Promise.resolve([]),
      message: async (request) => {
        await Promise.resolve();
        calls.push(request);

        return {
          model: "claude-haiku-5-5",
          text: JSON.stringify({
            level: 20,
            logistics: 10,
            role_fit: 40,
            skills: 30,
          }),
          tokensIn: 10,
          tokensOut: 10,
        };
      },
      pauseState: () => ({ paused: false, reason: null }),
      resume: () => undefined,
    };

    const prep = createPrepService({
      ai,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: reader(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("ready");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.user).toContain("roles: Backend Engineer");
    expect(calls[0]?.user).toContain("places: Berlin, Germany");
    expect(calls[0]?.user).toContain("work modes: remote");
    expect(engine.applications.detail(seeded.applicationId).score).toBe(100);

    const stored = engine.database.sqlite
      .query<{ data: string }, [string]>(
        "select data from events where application_id = ? and kind = 'prep.score'",
      )
      .all(seeded.applicationId);

    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0]?.data ?? "{}")).toEqual({
      level: 20,
      logistics: 10,
      roleFit: 40,
      skills: 30,
    });

    const detail = engine.applications.detail(seeded.applicationId);

    expect(detail.timeline.some((event) => event.kind === "prep.score")).toBe(
      false,
    );
  });
});
