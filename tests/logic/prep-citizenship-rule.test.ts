/**
 * A citizenship question is not a work-authorisation question (`docs/SPEC.md` §2.2, §8 step 4).
 *
 * "Are you legally authorized to work…" is answered from the user's confirmed `work_auth` fact. "Citizenship Status"
 * asks for a legal status the app has no fact for, so the honest mapping is `unknown`: the field stays blank and
 * highlighted instead of being filled from a different fact.
 */

import { describe, expect, test } from "bun:test";

import { mapQuestionByRules } from "@overture/engine/prep/question-rules";

describe("§8 step 4: citizenship is not work authorisation", () => {
  test("a citizenship status question is left for the person", () => {
    const mapping = mapQuestionByRules("Citizenship Status", "question_123");

    expect(mapping?.kind).toBe("unknown");
    expect(mapping?.factKey).toBeNull();
  });

  test("'are you a citizen' is left for the person too", () => {
    expect(
      mapQuestionByRules(
        "Are you a citizen or national of the United States?",
        "q",
      )?.kind,
    ).toBe("unknown");
  });

  test("work authorisation itself is still answered from the confirmed fact", () => {
    expect(
      mapQuestionByRules(
        "Are you legally authorized to work in the United States?",
        "q",
      ),
    ).toEqual({ factKey: "work_auth", kind: "fact" });
  });
});
