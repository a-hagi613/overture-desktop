import { describe, expect, test } from "bun:test";

import {
  antiSlopFindings,
  passesAntiSlop,
} from "@overture/engine/prep/anti-slop";

const clean =
  "I built the payments API in Go and Postgres at Northwind Logistics and led a team of four engineers. That work matches the billing platform in this role. I would like to bring it to your team.";

describe("§8 anti-slop: a letter that passes", () => {
  test("accepts plain prose with concrete detail", () => {
    expect(antiSlopFindings(clean)).toEqual([]);
    expect(passesAntiSlop(clean)).toBe(true);
  });
});

describe("§8 anti-slop: a letter that fails", () => {
  test("rejects the not-X-but-Y reveal", () => {
    const text =
      "This is not just a job, it is a mission. I built the payments API in Go.";

    expect(antiSlopFindings(text).map((finding) => finding.rule)).toContain(
      "not-x-but-y",
    );
  });

  test("rejects a three-item negation list", () => {
    const text =
      "No fluff, no filler, no buzzwords. I built the payments API in Go.";

    expect(antiSlopFindings(text).map((finding) => finding.rule)).toContain(
      "negation-list",
    );
  });

  test("rejects stock AI phrasing and inflated claims", () => {
    expect(
      antiSlopFindings("I am passionate about leveraging cutting-edge synergy.")
        .map((finding) => finding.rule)
        .toSorted(),
    ).toEqual(["inflation", "stock-phrase"]);
  });

  test("rejects a forced triad of adjectives", () => {
    const text =
      "I am driven, curious, and relentless about billing systems that scale.";

    expect(antiSlopFindings(text).map((finding) => finding.rule)).toContain(
      "forced-triad",
    );
  });

  test("rejects dashes used as dramatic punctuation", () => {
    const text =
      "I shipped the billing API — the one that moved four million requests.";

    expect(antiSlopFindings(text).map((finding) => finding.rule)).toContain(
      "dash-punctuation",
    );
  });

  test("rejects a one-line closer", () => {
    const text =
      "I built the payments API in Go and Postgres at Northwind Logistics. The rest is history.";

    expect(antiSlopFindings(text).map((finding) => finding.rule)).toContain(
      "one-line-closer",
    );
  });

  test("rejects an empty letter", () => {
    expect(antiSlopFindings("   ")).toEqual([
      { rule: "empty", detail: "the letter is empty" },
    ]);
  });

  test("names the sentence that broke a rule", () => {
    const findings = antiSlopFindings(
      "I would love to join. I am passionate about leveraging synergy.",
    );

    expect(findings[0]?.detail).toContain("passionate");
  });
});
