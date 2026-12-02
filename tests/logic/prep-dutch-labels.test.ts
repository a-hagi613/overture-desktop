/**
 * A board can print its questions in Dutch (`docs/SPEC.md` §8 step 4).
 *
 * CATS's Dutch board asks Voornaam/Achternaam/Telefoon. The deterministic rules must recognise them, or every
 * required name is an unknown question and a correct plan stays empty.
 */

import { describe, expect, test } from "bun:test";

import { formatFactValue } from "@overture/engine/prep/answer-value";
import { mapQuestionByRules } from "@overture/engine/prep/question-rules";
import type { FormField } from "@overture/engine/prep/form";

const textField = (label: string): FormField => ({
  fieldId: "name",
  fieldName: "firstName",
  fieldType: "text",
  label,
  options: [],
  position: 0,
  required: true,
});

describe("§8.4 Dutch question labels", () => {
  test("maps the common Dutch name and phone labels", () => {
    expect(mapQuestionByRules("Voornaam", "")?.factKey).toBe("legal_name");
    expect(mapQuestionByRules("Achternaam", "")?.factKey).toBe("legal_name");
    expect(mapQuestionByRules("Telefoon", "")?.factKey).toBe("phone");
    expect(mapQuestionByRules("E-mailadres", "")?.factKey).toBe("email");
    expect(mapQuestionByRules("Woonplaats", "")?.factKey).toBe("current_city");
  });

  test("splits a full legal name for German first and last name labels", () => {
    expect(mapQuestionByRules("Vorname", "")?.factKey).toBe("legal_name");
    expect(mapQuestionByRules("Nachname", "")?.factKey).toBe("legal_name");
    expect(
      formatFactValue({
        factKey: "legal_name",
        field: textField("Vorname"),
        value: "Jordan Avery",
      }),
    ).toBe("Jordan");
    expect(
      formatFactValue({
        factKey: "legal_name",
        field: textField("Nachname"),
        value: "Jordan Avery",
      }),
    ).toBe("Avery");
  });
});
