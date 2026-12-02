import { describe, expect, test } from "bun:test";

import type { ReviewAnswer } from "../../web/src/lib/review-card.ts";

import {
  canApprove,
  emptyRequiredAnswers,
  groupCardSections,
} from "../../web/src/lib/review-card.ts";

function answer(
  overrides: Partial<ReviewAnswer> & { fieldId: string },
): ReviewAnswer {
  return {
    fieldId: overrides.fieldId,
    label: overrides.label ?? "Some question",
    value: overrides.value ?? "Yes",
    source: overrides.source ?? "fact",
    flagged: overrides.flagged ?? false,
    required: overrides.required ?? false,
  };
}

describe("§9 card content order", () => {
  test("puts guesses, empty required fields first, then key fields, then the rest", () => {
    const sections = groupCardSections([
      answer({ fieldId: "misc", label: "Favourite editor" }),
      answer({
        fieldId: "salary",
        label: "Salary expectation",
        value: "120000",
      }),
      answer({
        fieldId: "guess",
        label: "How did you hear about us",
        value: "Job board",
        flagged: true,
        source: "guess",
      }),
      answer({
        fieldId: "empty",
        label: "Start date",
        value: "",
        required: true,
      }),
      answer({
        fieldId: "auth",
        label: "Work authorization in the US",
        value: "Yes",
      }),
    ]);

    expect(sections.attention.map((a) => a.fieldId)).toEqual([
      "guess",
      "empty",
    ]);
    expect(sections.key.map((a) => a.fieldId)).toEqual(["salary", "auth"]);
    expect(sections.rest.map((a) => a.fieldId)).toEqual(["misc"]);
  });

  test("an optional empty field is not an attention item", () => {
    const sections = groupCardSections([
      answer({
        fieldId: "optional",
        label: "Anything else",
        value: "",
        required: false,
      }),
    ]);

    expect(sections.attention).toEqual([]);
    expect(sections.rest.map((a) => a.fieldId)).toEqual(["optional"]);
  });
});

describe("§2.1 and §9 Approve gating", () => {
  test("Approve is disabled while any required answer is empty", () => {
    const answers = [
      answer({ fieldId: "name", label: "Name", value: "Ada", required: true }),
      answer({
        fieldId: "start",
        label: "Start date",
        value: "   ",
        required: true,
      }),
    ];

    expect(emptyRequiredAnswers(answers).map((a) => a.fieldId)).toEqual([
      "start",
    ]);
    expect(canApprove(answers)).toBe(false);
  });

  test("Approve is enabled when every required answer has a value", () => {
    const answers = [
      answer({ fieldId: "name", label: "Name", value: "Ada", required: true }),
      answer({ fieldId: "note", label: "Note", value: "", required: false }),
    ];

    expect(canApprove(answers)).toBe(true);
  });
});
