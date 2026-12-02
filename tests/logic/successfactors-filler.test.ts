import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import type { AdapterField, AdapterPlan } from "@overture/engine/ats";
import {
  readSuccessFactorsConfirmation,
  SUCCESSFACTORS_FORM_SELECTOR,
  successFactorsAdapter,
} from "@overture/engine/ats/successfactors/adapter";

import type { SuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import { startSuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";

/**
 * The SuccessFactors fixture suite (`docs/SPEC.md` §10.2–§10.5, §20): read → fill → verify against a local
 * PII-free Career Site Builder form with the real Camoufox driver. It never clicks Submit; the fixture site
 * proves that.
 */
setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const resumeField: AdapterField = {
  answer: null,
  fieldName: "resume",
  fieldType: "file",
  label: "Resume/CV",
  options: [],
  required: true,
};

const successFactorsFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "firstName",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "lastName",
    fieldType: "text",
    label: "Last Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "email",
    fieldType: "email",
    label: "Email",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "phone",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: "Canada",
    fieldName: "country",
    fieldType: "select",
    label: "Country",
    options: ["Canada", "United Kingdom", "United States"],
    required: true,
  },
  resumeField,
  {
    answer: "Yes",
    fieldName: "question_relocate",
    fieldType: "radio",
    label: "Are you willing to relocate for this role?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    answer: "https://example.test/in/alex",
    fieldName: "question_linkedin",
    fieldType: "url",
    label: "LinkedIn Profile",
    options: [],
    required: false,
  },
  {
    answer: "Available from March.",
    fieldName: "question_notes",
    fieldType: "textarea",
    label: "Anything else we should know?",
    options: [],
    required: false,
  },
];

describeBrowser("§10.2 SuccessFactors fixture suite", () => {
  let site: SuccessFactorsFixtureSite;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    site = await startSuccessFactorsFixtureSite();
    profileDir = mkdtempSync(join(tmpdir(), "overture-successfactors-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await site.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  const planFor = (
    path: string,
    fields: readonly AdapterField[],
    withResume = true,
  ): AdapterPlan => ({
    fields,
    resume: withResume
      ? {
          bytes: RESUME_BYTES,
          fieldName: "resume",
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${site.url}${path}`,
  });

  test("fills the application form, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("/apply/application", successFactorsFields);
    const page = await driver.open(plan.url);
    const filled = await successFactorsAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(9);

    const verified = await successFactorsAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });

    expect(await page.locator("#firstName").inputValue()).toBe("Jane");
    expect(await page.locator("#country").inputValue()).toBe("CA");
    expect(await page.locator("#question_linkedin").inputValue()).toBe(
      "https://example.test/in/alex",
    );
    expect(await page.locator("#question_relocate_yes").isChecked()).toBe(true);
    expect(
      await page
        .locator("#resume")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);

    // §2.8: the adapter fills, it never submits. The fixture site must see no submission at all.
    expect(site.state.submissions).toBe(0);
  });

  test("resolves a field from its label when the plan has no control name", async () => {
    const labelled: readonly AdapterField[] = [
      {
        answer: "Grace",
        fieldName: null,
        fieldType: "text",
        label: "First Name",
        options: [],
        required: true,
      },
    ];

    const page = await driver.open(`${site.url}/apply/application`);

    const filled = await successFactorsAdapter.fill(
      page,
      planFor("/apply/application", labelled, false),
    );

    expect(filled.failures).toEqual([]);
    expect(await page.locator("#firstName").inputValue()).toBe("Grace");
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("/apply/application", successFactorsFields);
    const page = await driver.open(plan.url);

    await successFactorsAdapter.fill(page, plan);

    const changed = successFactorsFields.map((field) =>
      field.fieldName === "email"
        ? { ...field, answer: "other@example.test" }
        : field,
    );

    const verified = await successFactorsAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");

    const problem = verified.problems.find(
      (candidate) => candidate.fieldName === "email",
    );

    expect(problem?.kind).toBe("value_mismatch");
    expect(problem?.unexpected).toBe(false);
  });

  test("fails closed when the page holds no application form", async () => {
    const page = await driver.open(`${site.url}/apply/thanks`);

    const filled = await successFactorsAdapter.fill(
      page,
      planFor("/apply/thanks", successFactorsFields, false),
    );

    expect(filled.formFound).toBe(false);
    expect(filled.filled).toBe(0);
  });

  test("recognises the confirmation page only when the application went through", async () => {
    const confirmed = await driver.open(`${site.url}/apply/thanks`);

    expect(await readSuccessFactorsConfirmation(confirmed)).toBe(true);

    const unfinished = await driver.open(`${site.url}/apply/application`);

    expect(await readSuccessFactorsConfirmation(unfinished)).toBe(false);
  });

  test("keeps the registered selector in step with the fixture", () => {
    expect(successFactorsAdapter.formSelector).toBe(
      SUCCESSFACTORS_FORM_SELECTOR,
    );
    expect(site.state.formLoads).toBeGreaterThan(0);
  });
});
