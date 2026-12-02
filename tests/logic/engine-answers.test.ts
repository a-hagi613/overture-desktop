import { afterEach, describe, expect, test } from "bun:test";

import {
  patchAnswers,
  readAnswers,
  replaceAnswers,
} from "../../engine/src/core/answers.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

describe("§6 application answers carry the required flag", () => {
  test("replaceAnswers persists required and readAnswers returns it", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    const dependencies = {
      database: engine.database,
      vault: engine.vault,
      clock: engine.clock,
    };

    replaceAnswers(dependencies, seeded.applicationId, [
      {
        fieldId: "f_name",
        label: "Full name",
        value: "Ada Lovelace",
        source: "fact",
        flagged: false,
        required: true,
      },
      {
        fieldId: "f_note",
        label: "Anything else?",
        value: "No",
        source: "user",
        flagged: false,
      },
    ]);

    const read = readAnswers(dependencies, seeded.applicationId);

    expect(read.map((answer) => [answer.fieldId, answer.required])).toEqual([
      ["f_name", true],
      ["f_note", false],
    ]);
  });

  test("patchAnswers inserts not-required answers and keeps the flag on an edit", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    const dependencies = {
      database: engine.database,
      vault: engine.vault,
      clock: engine.clock,
    };

    replaceAnswers(dependencies, seeded.applicationId, [
      {
        fieldId: "f_name",
        label: "Full name",
        value: "Ada Lovelace",
        source: "fact",
        flagged: false,
        required: true,
      },
    ]);

    patchAnswers(dependencies, seeded.applicationId, [
      { fieldId: "f_name", value: "Ada Byron" },
      { fieldId: "f_new", value: "A new answer" },
    ]);

    const read = readAnswers(dependencies, seeded.applicationId);

    expect(
      read.map((answer) => [answer.fieldId, answer.value, answer.required]),
    ).toEqual([
      ["f_name", "Ada Byron", true],
      ["f_new", "A new answer", false],
    ]);
  });

  test("the stored value is sealed at rest", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    replaceAnswers(
      { database: engine.database, vault: engine.vault, clock: engine.clock },
      seeded.applicationId,
      [
        {
          fieldId: "f_name",
          label: "Full name",
          value: "Ada Lovelace",
          source: "fact",
          flagged: false,
          required: true,
        },
      ],
    );

    const row = engine.database.sqlite
      .query<{ value: string; required: number }, [string]>(
        "SELECT value, required FROM application_answers WHERE application_id = ?",
      )
      .get(seeded.applicationId);

    expect(row?.required).toBe(1);
    expect(row?.value).not.toContain("Ada Lovelace");
  });
});
