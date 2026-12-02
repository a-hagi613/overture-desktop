import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { adapterFor } from "@overture/engine/ats";
import {
  APPLICANTPRO_FORM_SELECTOR,
  readApplicantProFormHtml,
} from "@overture/engine/ats/applicantpro/reader";
import {
  CATSONE_FORM_SELECTOR,
  readCatsoneFormHtml,
} from "@overture/engine/ats/catsone/reader";
import {
  HERP_FORM_SELECTOR,
  herpApplyUrl,
  readHerpFormHtml,
} from "@overture/engine/ats/herp/reader";
import {
  ISOLVED_HIRE_FORM_SELECTOR,
  readIsolvedHireFormHtml,
} from "@overture/engine/ats/isolved-hire/reader";
import {
  ONLYFY_FORM_SELECTOR,
  readOnlyfyFormHtml,
} from "@overture/engine/ats/onlyfy/reader";
import {
  PAYLOCITY_FORM_SELECTOR,
  readPaylocityFormHtml,
} from "@overture/engine/ats/paylocity/reader";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(path: string) {
  return readFileSync(join(FIXTURES, path), "utf8");
}

interface HostedControl {
  fieldName: string;
  fieldType: string;
  label: string;
}

/** The control set Overture recorded for the hosted boards (`test/e2e/fixtures/batch4`). */
const HOSTED_CONTROLS: readonly HostedControl[] = [
  { fieldName: "first_name", fieldType: "text", label: "First name" },
  { fieldName: "last_name", fieldType: "text", label: "Last name" },
  { fieldName: "email", fieldType: "email", label: "Email" },
  { fieldName: "phone", fieldType: "phone", label: "Phone" },
  { fieldName: "resume", fieldType: "file", label: "Resume" },
  {
    fieldName: "sponsorship_required",
    fieldType: "radio",
    label:
      "Will you now, or in the future, require visa sponsorship to legally work in the country where this role is based?",
  },
  {
    fieldName: "privacy_consent",
    fieldType: "checkbox",
    label:
      "I agree to the privacy notice and the processing of my personal data.",
  },
];

describe("§8 step 2 bundle D readers", () => {
  test("registers every bundle D family with its own adapter and form selector", () => {
    for (const ats of [
      "paylocity",
      "isolved_hire",
      "applicantpro",
      "catsone",
      "onlyfy",
      "herp",
    ] as const) {
      expect(adapterFor(ats)?.ats).toBe(ats);
    }

    const selectors = [
      PAYLOCITY_FORM_SELECTOR,
      ISOLVED_HIRE_FORM_SELECTOR,
      APPLICANTPRO_FORM_SELECTOR,
      CATSONE_FORM_SELECTOR,
      ONLYFY_FORM_SELECTOR,
      HERP_FORM_SELECTOR,
    ];

    expect(selectors.every((selector) => selector.trim() !== "")).toBe(true);
    expect(adapterFor("herp")?.formSelector).toBe(HERP_FORM_SELECTOR);
    expect(adapterFor("catsone")?.formSelector).toBe(CATSONE_FORM_SELECTOR);
  });
});

describe("§8 step 2 Paylocity", () => {
  test("reads the application form and its sponsorship question", async () => {
    const read = await readPaylocityFormHtml(fixture("paylocity/apply.html"));

    expect(read.formLoaded).toBe(true);
    expect(read.path).toBe("paylocity");
    expect(
      read.questions.map((question) => [
        question.fieldName,
        question.fieldType,
        question.label,
      ]),
    ).toEqual([
      ["first_name", "text", "First name"],
      ["last_name", "text", "Last name"],
      ["email", "email", "Email"],
      ["phone", "phone", "Phone"],
      ["resume", "file", "Resume"],
      [
        "sponsorship_required",
        "radio",
        "Will you now, or in the future, require visa sponsorship to legally work in the country where this role is based?",
      ],
      [
        "privacy_consent",
        "checkbox",
        "I agree to the privacy notice and the processing of my personal data.",
      ],
    ]);
    expect(read.questions[5]?.options).toEqual(["Yes", "No"]);
    expect(read.questions[5]?.required).toBe(true);
    expect(read.questions[6]?.required).toBe(true);
  });
});

describe("§8 step 2 the hosted bundle D boards", () => {
  const hosted = [
    ["isolved_hire", readIsolvedHireFormHtml, "isolved-hire/apply.html"],
    ["applicantpro", readApplicantProFormHtml, "applicantpro/apply.html"],
    ["onlyfy", readOnlyfyFormHtml, "onlyfy/apply.html"],
  ] as const;

  test("reads CATS's live apply form, whose controls are named per render", async () => {
    const result = await readCatsoneFormHtml(fixture("catsone/apply.html"));

    expect(result.formLoaded).toBe(true);
    expect(result.questions).toHaveLength(9);
    expect(result.questions[0]).toMatchObject({
      fieldType: "text",
      label: "Voornaam",
      required: true,
    });
    expect(
      result.questions.filter((question) => question.fieldType === "file"),
    ).toHaveLength(1);
    expect(result.questions.map((question) => question.label)).toContain(
      "Upload CV",
    );
    expect(
      result.questions.some((question) => question.fieldName === "application"),
    ).toBe(false);
  });

  for (const [board, read, fixturePath] of hosted) {
    test(`reads ${board}'s recorded controls, kinds and required flags`, async () => {
      const result = await read(fixture(fixturePath));

      expect(result.formLoaded).toBe(true);
      expect(result.path).toBe(board);
      expect(
        result.questions.map((question) => [
          question.fieldName,
          question.fieldType,
          question.label,
        ]),
      ).toEqual(
        HOSTED_CONTROLS.map((control) => [
          control.fieldName,
          control.fieldType,
          control.label,
        ]),
      );
      expect(result.questions.some((question) => question.required)).toBe(true);
    });
  }
});

describe("§8 step 2 HERP", () => {
  const props = fixture("herp/apply.html");

  test("reads the employer's visible fields from the page's React props", () => {
    const read = readHerpFormHtml(props);

    expect(read.kind).toBe("questions");

    if (read.kind !== "questions") {
      return;
    }

    expect(
      read.plan.fields.map((field) => [
        field.fieldName,
        field.fieldType,
        field.label,
      ]),
    ).toEqual([
      ["name", "text", "Name"],
      ["email", "email", "Email"],
      ["telephoneNumber", "phone", "Phone"],
      ["currentCompany", "text", "Current company"],
      ["career", "textarea", "Work experience"],
      ["messageToCompany", "textarea", "Message"],
      ["links", "url", "Website"],
      ["dateOfBirth", "date", "Date of birth"],
      ["resumes", "file", "Resume"],
      [
        "privacyPolicy",
        "checkbox",
        "I agree to the privacy policy and the handling of my personal data.",
      ],
    ]);
    expect(
      read.plan.fields
        .filter((field) => field.required)
        .map((field) => field.fieldName),
    ).toEqual(["name", "email", "privacyPolicy"]);
    expect(
      read.plan.fields.some((field) => field.fieldName === "desiredSalary"),
    ).toBe(false);
    expect(
      read.plan.fields.some((field) => field.fieldName === "otherFiles"),
    ).toBe(false);
  });

  test("rejects a page that is not a HERP apply form", () => {
    expect(readHerpFormHtml("<html></html>").kind).toBe("unavailable");
    expect(
      readHerpFormHtml(
        '<script id="herp-react-props" type="application/json">{"applyFormPage":false}</script>',
      ).kind,
    ).toBe("unavailable");
  });

  test("derives the apply URL without duplicating the suffix", () => {
    expect(herpApplyUrl("https://herp.careers/v1/acme/HP-1001")).toBe(
      "https://herp.careers/v1/acme/HP-1001/apply",
    );
    expect(herpApplyUrl("https://herp.careers/v1/acme/HP-1001/apply")).toBe(
      "https://herp.careers/v1/acme/HP-1001/apply",
    );
    expect(herpApplyUrl("https://herp.careers/v1/acme")).toBeNull();
  });
});
