import { describe, expect, test } from "bun:test";

import { hashAnswers as engineHashAnswers } from "../../engine/src/core/answers-hash.ts";

import { hashAnswers as webHashAnswers } from "../../web/src/lib/answers-hash.ts";

const answers = [
  {
    fieldId: "z-last",
    label: "Last question",
    value: "Yes",
    source: "fact" as const,
    flagged: false,
  },
  {
    fieldId: "a-first",
    label: "How did you hear about us",
    value: "Job board",
    source: "guess" as const,
    flagged: true,
  },
  {
    fieldId: "m-mid",
    label: "Start date",
    value: "",
    source: "user" as const,
    flagged: false,
  },
];

describe("§6 answers hash: the card and the engine must agree", () => {
  test("the web hash equals the engine hash for the same answers, in any order", () => {
    const reversed = [...answers].toReversed();

    expect(webHashAnswers(answers)).toBe(engineHashAnswers(answers));
    expect(webHashAnswers(reversed)).toBe(engineHashAnswers(answers));
  });

  test("a blank required answer is part of the hash in both places", () => {
    const withBlank = [
      ...answers,
      {
        fieldId: "b-blank",
        label: "Preferred office code",
        value: "",
        source: "blank" as const,
        flagged: false,
      },
    ];

    expect(webHashAnswers(withBlank)).toBe(engineHashAnswers(withBlank));
    expect(webHashAnswers(withBlank)).not.toBe(webHashAnswers(answers));
  });

  test("changing any shown value changes the hash", () => {
    const edited = answers.map((a) =>
      a.fieldId === "m-mid" ? { ...a, value: "2027-01-01" } : a,
    );

    expect(webHashAnswers(edited)).not.toBe(webHashAnswers(answers));
  });
});
