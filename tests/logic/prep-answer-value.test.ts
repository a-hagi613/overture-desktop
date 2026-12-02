/**
 * A saved fact may only become an answer the form itself already says (`docs/SPEC.md` §2.2, §8 step 4).
 *
 * Real SpaceX Greenhouse options are used verbatim here, because they are the shape that broke: a required
 * "Citizenship Status" select offers six legal statuses, and a general "authorized to work" fact matched one of
 * them by substring, which told the employer the person is on DACA. The rule is now one-directional: a fact that
 * says more than an option can pick that option; an option that says more than the fact can never be picked.
 */

import { describe, expect, test } from "bun:test";

import {
  chooseOption,
  formatFactValue,
} from "@overture/engine/prep/answer-value";
import type { FormField } from "@overture/engine/prep/form";

const CITIZENSHIP_OPTIONS = [
  "(a) U.S. citizen or national of the United States",
  "(b) U.S. lawful permanent resident",
  "(c) Refugee under 8 U.S.C. 1157",
  "(d) Asylee under 8 U.S.C. 1158",
  "(e) Authorized to work in the United States under the Deferred Action for Childhood Arrivals (DACA) program",
  "(f) Other (please explain)",
];

const WORK_AUTH_OPTIONS = [
  "I am authorized to work in the United States for any employer",
  "I am authorized to work in the United States for my present employer only",
  "I require sponsorship to work in the United States",
  "I am not authorized to work in the United States",
  "My status to work in the United States is unknown",
];

function select(label: string, options: readonly string[]): FormField {
  return {
    fieldId: "q_status",
    fieldName: "q_status",
    fieldType: "select",
    label,
    options: [...options],
    position: 0,
    required: true,
  };
}

function numberField(label: string): FormField {
  return {
    fieldId: "q_pay",
    fieldName: "q_pay",
    fieldType: "number",
    label,
    options: [],
    position: 0,
    required: true,
  };
}

describe("§2.2: an option may not say more than the fact", () => {
  test("a general work-authorisation fact never selects a specific legal status", () => {
    expect(
      chooseOption(
        CITIZENSHIP_OPTIONS,
        "Authorized to work in the United States",
      ),
    ).toBeNull();
  });

  test("it never widens 'authorized to work' into 'for any employer'", () => {
    expect(
      chooseOption(
        WORK_AUTH_OPTIONS,
        "Authorized to work in the United States",
      ),
    ).toBeNull();
  });

  test("the exact status still answers its own option", () => {
    expect(
      chooseOption(CITIZENSHIP_OPTIONS, "(b) U.S. lawful permanent resident"),
    ).toBe("(b) U.S. lawful permanent resident");
  });

  test("a fact that says more than the option still picks it", () => {
    expect(
      chooseOption(
        ["Immediately", "2 weeks", "1 month"],
        "2 weeks after an offer",
      ),
    ).toBe("2 weeks");
  });

  test("yes and no facts still pick the form's own yes and no", () => {
    expect(chooseOption(["Yes", "No", "Prefer not to say"], "Yes")).toBe("Yes");
    expect(chooseOption(["Yes, I agree", "No, I do not"], "no")).toBe(
      "No, I do not",
    );
  });

  test("a field with one offer and a fact that is not in it stays blank", () => {
    const value = formatFactValue({
      factKey: "work_auth",
      field: select("Citizenship Status", CITIZENSHIP_OPTIONS),
      value: "Authorized to work in the United States",
    });

    expect(value).toBeNull();
  });

  test("a number field takes the number out of a formatted salary fact", () => {
    expect(
      formatFactValue({
        factKey: "salary_expectation",
        field: numberField("Desired Compensation:"),
        value: "CAD 120,000 per year",
      }),
    ).toBe("120000");

    expect(
      formatFactValue({
        factKey: "salary_expectation",
        field: numberField("Desired Compensation:"),
        value: "Open to discussion",
      }),
    ).toBeNull();
  });
});
