import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  answerPlan,
  createFactSource,
} from "@overture/engine/prep/answer-plan";
import type { AnswerPlanInput } from "@overture/engine/prep/answer-plan";
import { memoryQuestionBank } from "@overture/engine/prep/question-bank";
import type { FormField } from "@overture/engine/prep/form.ts";
import { portalFields } from "@overture/engine/ats/portal/reader";
import { parseBamboohrDetail } from "@overture/engine/ats/bamboohr/reader";
import { readHireologyFormHtml } from "@overture/engine/ats/hireology/reader";
import { readJazzhrFormHtml } from "@overture/engine/ats/jazzhr/reader";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(path: string) {
  return readFileSync(join(FIXTURES, path), "utf8");
}

const addressFacts = {
  current_city: "Toronto",
  current_country: "Canada",
  postal_code: "M5V 2T6",
  state_region: "ON",
  street_address_line1: "123 Sample Street",
  street_address_line2: "Suite 400",
};

function field(overrides: Partial<FormField>): FormField {
  return {
    fieldId: "field",
    fieldName: "field",
    label: "Field",
    fieldType: "text",
    required: false,
    options: [],
    position: 0,
    ...overrides,
  };
}

function planInput(
  fields: FormField[],
  values: Readonly<Record<string, string>> = addressFacts,
): AnswerPlanInput {
  return {
    bank: memoryQuestionBank(),
    currentYear: 2026,
    facts: createFactSource({ values }),
    fields,
    guesses: {
      age_18_plus: true,
      how_did_you_hear: true,
      preferred_name: true,
    },
    job: { countryCode: "CA", currency: null },
    mapper: null,
  };
}

async function valuesFor(fields: FormField[]) {
  const plan = await answerPlan(planInput(fields));

  return new Map(
    plan.fields.map((planned) => [planned.field.fieldId, planned]),
  );
}

describe("§8 address questions fill from the optional address facts", () => {
  test("Paylocity's live address labels use street line 1 and ZIP", async () => {
    const planned = await valuesFor([
      field({
        fieldId: "street",
        fieldName: "public-site-address-address-1",
        label: "Address Line 1",
        required: true,
      }),
      field({
        fieldId: "zip",
        fieldName: "public-site-address-zip",
        label: "Zip Code",
        required: true,
      }),
    ]);

    expect(planned.get("street")?.value).toBe("123 Sample Street");
    expect(planned.get("street")?.factKey).toBe("street_address_line1");
    expect(planned.get("zip")?.value).toBe("M5V 2T6");
    expect(planned.get("zip")?.factKey).toBe("postal_code");
  });

  test("HiringThing's address labels use each stored part and never the country for state", async () => {
    const planned = await valuesFor([
      field({ fieldId: "line1", label: "Address Line 1" }),
      field({ fieldId: "line2", label: "Address Line 2" }),
      field({ fieldId: "zip", label: "ZIP/Postal Code" }),
      field({ fieldId: "state", label: "State/Province" }),
      field({ fieldId: "country", label: "Country" }),
    ]);

    expect(planned.get("line1")?.value).toBe("123 Sample Street");
    expect(planned.get("line2")?.value).toBe("Suite 400");
    expect(planned.get("zip")?.value).toBe("M5V 2T6");
    expect(planned.get("state")?.value).toBe("ON");
    expect(planned.get("country")?.value).toBe("Canada");
  });

  test("Workday's address line 1 uses the street fact", async () => {
    const planned = await valuesFor([
      field({
        fieldId: "line1",
        fieldName: "addressSection_addressLine1",
        label: "Address Line 1",
        required: true,
      }),
    ]);

    expect(planned.get("line1")?.value).toBe("123 Sample Street");
  });

  test("BambooHR's Address, Province, Postal Code and Country fields each keep their own fact", async () => {
    const planned = await valuesFor([
      field({
        fieldId: "street",
        fieldName: "streetAddress.value",
        label: "Address",
      }),
      field({
        fieldId: "state",
        fieldName: "state.value",
        label: "Province",
        fieldType: "select",
        options: ["ON", "QC"],
      }),
      field({ fieldId: "zip", fieldName: "zip.value", label: "Postal Code" }),
      field({
        fieldId: "country",
        fieldName: "countryId.value",
        label: "Country",
        fieldType: "select",
        options: ["Canada", "United States"],
      }),
    ]);

    expect(planned.get("street")?.value).toBe("123 Sample Street");
    expect(planned.get("state")?.value).toBe("ON");
    expect(planned.get("state")?.factKey).toBe("state_region");
    expect(planned.get("zip")?.value).toBe("M5V 2T6");
    expect(planned.get("country")?.value).toBe("Canada");
    expect(planned.get("country")?.factKey).toBe("current_country");
  });

  test("a Workday-style countryRegion control name maps to the region fact, not the country", async () => {
    const planned = await valuesFor([
      field({
        fieldId: "region",
        fieldName: "addressSection_countryRegion",
        label: "Field",
        required: true,
      }),
    ]);

    expect(planned.get("region")?.factKey).toBe("state_region");
    expect(planned.get("region")?.value).toBe("ON");
  });

  test("a personal statement field is not mistaken for a state", async () => {
    const planned = await valuesFor([
      field({
        fieldId: "statement",
        fieldName: "candidate_statement",
        label: "Personal statement",
        fieldType: "textarea",
        required: true,
      }),
    ]);

    expect(planned.get("statement")?.value).toBeNull();
    expect(planned.get("statement")?.factKey).not.toBe("state_region");
  });

  test("a state field is never filled from the country fact", async () => {
    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "state",
            label: "State/Province",
            required: true,
          }),
        ],
        { current_country: "Canada" },
      ),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.factKey).toBe("state_region");
    expect(plan.fields[0]?.blocked).toBe("missing_fact");
    expect(plan.fields[0]?.flagged).toBe(true);
  });

  test("a model cannot answer a region question from the country", async () => {
    const plan = await answerPlan({
      ...planInput([
        field({
          fieldId: "region",
          label: "Home region",
          required: true,
        }),
      ]),
      mapper: {
        map: async (questions) =>
          await Promise.resolve(
            new Map(
              questions.map((question) => [
                question.fieldId,
                { factKey: "current_country", kind: "fact" as const },
              ]),
            ),
          ),
      },
    });

    expect(plan.fields[0]?.factKey).toBe("state_region");
    expect(plan.fields[0]?.value).toBe("ON");
  });

  test("a required address field with no stored value goes to Needs you", async () => {
    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "line1",
            label: "Address Line 1",
            required: true,
          }),
        ],
        {},
      ),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.blocked).toBe("missing_fact");
    expect(plan.fields[0]?.flagged).toBe(true);
  });

  test("BambooHR's detail fixture maps its address controls", async () => {
    const read = parseBamboohrDetail(fixture("bamboohr/detail.json"));

    if (read === null) {
      throw new Error("the BambooHR detail fixture must parse");
    }

    const fields = portalFields(read.questions);
    const planned = await valuesFor(fields);

    const valueFor = (label: string) => {
      const match = fields.find((entry) => entry.label === label);

      return match === undefined
        ? null
        : (planned.get(match.fieldId)?.value ?? null);
    };

    expect(valueFor("Street Address")).toBe("123 Sample Street");
    expect(valueFor("State / Province")).toBe("ON");
    expect(valueFor("Postal Code")).toBe("M5V 2T6");
    expect(valueFor("Country")).toBe("Canada");
    expect(valueFor("City")).toBe("Toronto");
  });

  test("Hireology's apply fixture maps its address controls", async () => {
    const read = await readHireologyFormHtml(fixture("hireology/apply.html"));
    const fields = portalFields(read.questions);
    const planned = await valuesFor(fields);

    const valueFor = (label: string) => {
      const match = fields.find((entry) => entry.label === label);

      return match === undefined
        ? null
        : (planned.get(match.fieldId)?.value ?? null);
    };

    expect(valueFor("Address")).toBe("123 Sample Street");
    expect(valueFor("City")).toBe("Toronto");
    expect(valueFor("State/Province")).toBe("ON");
    expect(valueFor("Zip/Postal Code")).toBe("M5V 2T6");
  });

  test("JazzHR's apply fixture maps its address controls", async () => {
    const read = await readJazzhrFormHtml(fixture("jazzhr/live.html"));
    const fields = portalFields(read.questions);
    const planned = await valuesFor(fields);

    const valueFor = (label: string) => {
      const match = fields.find((entry) => entry.label === label);

      return match === undefined
        ? null
        : (planned.get(match.fieldId)?.value ?? null);
    };

    expect(valueFor("Address")).toBe("123 Sample Street");
    expect(valueFor("City")).toBe("Toronto");
    expect(valueFor("State/Province")).toBe("ON");
    expect(valueFor("Postal")).toBe("M5V 2T6");
  });
});
