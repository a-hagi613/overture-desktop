import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  findQuestion,
  normalizeQuestionText,
  questionFingerprint,
  upsertQuestion,
} from "../../engine/src/core/questions.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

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

describe("§14.1 question fingerprints", () => {
  test("uses HMAC and normalises case and spacing", () => {
    const engine = harness();
    const question = "  What   is your notice period? ";
    const fingerprint = questionFingerprint(engine.vault, question);

    expect(normalizeQuestionText(question)).toBe("what is your notice period?");
    expect(fingerprint).toBe(
      questionFingerprint(engine.vault, "What is your notice period?"),
    );
    expect(fingerprint).not.toBe(
      createHash("sha256").update("What is your notice period?").digest("hex"),
    );
  });

  test("stores and finds a mapping without storing the text", () => {
    const engine = harness();
    const question = "Are you legally authorised to work here?";

    upsertQuestion(engine.database, engine.vault, {
      text: question,
      kind: "fact",
      factKey: "work_auth",
    });

    expect(
      findQuestion(
        engine.database,
        engine.vault,
        "are you legally authorised to work here?",
      ),
    ).toMatchObject({ kind: "fact", factKey: "work_auth" });
    expect(
      findQuestion(engine.database, engine.vault, "A new question"),
    ).toBeNull();

    const rows = engine.database.sqlite
      .query<{ text_hmac: string }, []>("SELECT text_hmac FROM questions")
      .all();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.text_hmac).not.toContain("authorised");
    expect(rows[0]?.text_hmac).toHaveLength(64);
  });
});
