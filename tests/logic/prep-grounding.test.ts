import { describe, expect, test } from "bun:test";

import {
  fitSentences,
  groundClaims,
  resumeLineText,
  resumeLines,
  wordCount,
} from "@overture/engine/prep/grounding";

const resumeText = [
  "Jordan Avery",
  "Senior Backend Engineer at Northwind Logistics since 2021.",
  "Built a payments API in Go and Postgres that handled 4 million requests a day.",
  "Led a team of four engineers.",
].join("\n");

const lines = resumeLines(resumeText);

describe("§8 grounding: uncited factual sentences are deleted", () => {
  test("keeps a sentence whose citation supports it", () => {
    const kept = groundClaims(
      [
        {
          text: "I built a payments API in Go and Postgres.",
          resumeLineIds: ["L3"],
        },
      ],
      lines,
      { employers: ["Northwind Logistics"] },
    );

    expect(kept.map((claim) => claim.text)).toEqual([
      "I built a payments API in Go and Postgres.",
    ]);
  });

  test("deletes a sentence whose citation does not contain its numbers", () => {
    const kept = groundClaims(
      [
        {
          text: "The payments API handled 9 million requests a day.",
          resumeLineIds: ["L3"],
        },
      ],
      lines,
      { employers: [] },
    );

    expect(kept).toEqual([]);
  });

  test("deletes a sentence that cites a line the resume does not have", () => {
    const kept = groundClaims(
      [{ text: "I led a team of four engineers.", resumeLineIds: ["L99"] }],
      lines,
      { employers: [] },
    );

    expect(kept).toEqual([]);
  });

  test("deletes an uncited sentence that states a fact", () => {
    const kept = groundClaims(
      [
        { text: "I am fluent in Rust.", resumeLineIds: [] },
        { text: "I would like to join your team.", resumeLineIds: [] },
      ],
      lines,
      { employers: [] },
    );

    expect(kept.map((claim) => claim.text)).toEqual([
      "I would like to join your team.",
    ]);
  });

  test("deletes a sentence naming an employer the citation never mentions", () => {
    const kept = groundClaims(
      [
        {
          text: "I led engineering at Contoso Freight.",
          resumeLineIds: ["L4"],
        },
      ],
      lines,
      { employers: ["Contoso Freight"] },
    );

    expect(kept).toEqual([]);
  });
});

describe("§8 resume lines and word budgets", () => {
  test("numbers every non-empty line so a claim can cite it", () => {
    expect(lines).toEqual([
      { id: "L1", text: "Jordan Avery" },
      {
        id: "L2",
        text: "Senior Backend Engineer at Northwind Logistics since 2021.",
      },
      {
        id: "L3",
        text: "Built a payments API in Go and Postgres that handled 4 million requests a day.",
      },
      { id: "L4", text: "Led a team of four engineers." },
    ]);
    expect(resumeLineText(lines, "L3")).toContain("payments API");
    expect(resumeLineText(lines, "L42")).toBeNull();
  });

  test("counts words and fits whole sentences inside a limit", () => {
    expect(wordCount("one two  three")).toBe(3);
    expect(fitSentences(["one two", "three four", "five six"], 4)).toEqual([
      "one two",
      "three four",
    ]);
  });
});
