/**
 * The P4 prep seam wired to the P8 Greenhouse HTTP reader (`docs/SPEC.md` §8).
 *
 * A discovered Greenhouse job is read from the board's question API, planned from confirmed facts and stored as a
 * `ready` card with its answers; a form that cannot be read becomes `needs_you`, never lost.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { createPrepService } from "@overture/engine/prep/prep-service";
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
});
