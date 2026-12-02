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
  readWorkdayConfirmation,
  WORKDAY_FORM_SELECTOR,
  workdayAdapter,
} from "@overture/engine/ats/workday/adapter";

import type { WorkdayFixtureTenant } from "./workday-fixture-server.ts";
import { startWorkdayFixtureTenant } from "./workday-fixture-server.ts";

/**
 * The Workday fixture suite (`docs/SPEC.md` §10.2–§10.5, §20): read → fill → verify against a local PII-free
 * step page with the real Camoufox driver. It never clicks Submit; the fixture tenant proves that.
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

const workdayFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "legalNameSection_firstName",
    fieldType: "text",
    label: "Given Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "legalNameSection_lastName",
    fieldType: "text",
    label: "Family Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "email",
    fieldType: "email",
    label: "Email Address",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "phoneNumber",
    fieldType: "phone",
    label: "Phone Number",
    options: [],
    required: false,
  },
  {
    answer: "1 Sample Street",
    fieldName: "addressSection_addressLine1",
    fieldType: "text",
    label: "Address Line 1",
    options: [],
    required: true,
  },
  {
    answer: "Canada",
    fieldName: "country",
    fieldType: "select",
    label: "Country",
    options: ["Canada", "United States of America", "United Kingdom"],
    required: false,
  },
  resumeField,
  {
    answer: "Yes",
    fieldName: "question_authorizedToWork",
    fieldType: "radio",
    label: "Are you legally authorized to work in the country of this role?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    answer: "https://example.test/alex",
    fieldName: "question_website",
    fieldType: "url",
    label: "Portfolio or website",
    options: [],
    required: false,
  },
  {
    answer: "Job board",
    fieldName: "question_howDidYouHear",
    fieldType: "textarea",
    label: "How did you hear about us?",
    options: [],
    required: false,
  },
];

describeBrowser("§10.2 Workday fixture suite", () => {
  let tenant: WorkdayFixtureTenant;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    tenant = await startWorkdayFixtureTenant();
    profileDir = mkdtempSync(join(tmpdir(), "overture-workday-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await tenant.close();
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
    url: `${tenant.url}${path}`,
  });

  test("fills the application step, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("/apply/application", workdayFields);
    const page = await driver.open(plan.url);
    const filled = await workdayAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(10);

    const verified = await workdayAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });

    expect(await page.locator("#legalNameSection_firstName").inputValue()).toBe(
      "Jane",
    );
    expect(await page.locator("#email").inputValue()).toBe(
      "jane.doe@example.test",
    );
    expect(await page.locator("#country").inputValue()).toBe("Canada");
    expect(
      await page
        .locator("#resume")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(
      await page.locator("#question_authorizedToWork_yes").isChecked(),
    ).toBe(true);

    // §2.8: the adapter fills, it never submits. The fixture tenant must see no submission at all.
    expect(tenant.state.submissions).toBe(0);
  });

  test("resolves a field from its label when the plan has no control name", async () => {
    const labelled: readonly AdapterField[] = [
      {
        answer: "Grace",
        fieldName: null,
        fieldType: "text",
        label: "Given Name",
        options: [],
        required: true,
      },
    ];

    const plan = planFor("/apply/application", labelled, false);
    const page = await driver.open(plan.url);

    const filled = await workdayAdapter.fill(page, plan);

    expect(filled.failures).toEqual([]);
    expect(await page.locator("#legalNameSection_firstName").inputValue()).toBe(
      "Grace",
    );
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("/apply/application", workdayFields);
    const page = await driver.open(plan.url);

    await workdayAdapter.fill(page, plan);

    const changed = workdayFields.map((field) =>
      field.fieldName === "legalNameSection_firstName"
        ? { ...field, answer: "Grace" }
        : field,
    );

    const verified = await workdayAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");

    const problem = verified.problems.find(
      (candidate) => candidate.fieldName === "legalNameSection_firstName",
    );

    expect(problem?.kind).toBe("value_mismatch");
    expect(problem?.unexpected).toBe(false);
  });

  test("reports a required answer the plan left empty instead of guessing", async () => {
    const plan = planFor("/apply/application", workdayFields, false);
    const page = await driver.open(plan.url);

    // A resume-only plan: every other required field is unanswered.
    const resumeOnly = planFor("/apply/application", [resumeField]);

    const filled = await workdayAdapter.fill(page, resumeOnly);

    expect(filled.formFound).toBe(true);
    expect(filled.filled).toBe(1);

    const verified = await workdayAdapter.verify(page, resumeOnly);

    expect(verified.outcome).not.toBe("ok");
    expect(verified.problems.length).toBeGreaterThan(0);
    expect(
      verified.problems.some(
        (candidate) => candidate.kind === "unexpected_required",
      ),
    ).toBe(true);
    expect(verified.captcha.present).toBe(false);
  });

  test("fails closed when the page holds no apply step", async () => {
    const plan = planFor("/apply/confirmation", workdayFields, false);
    const page = await driver.open(plan.url);

    const filled = await workdayAdapter.fill(page, plan);

    expect(filled.formFound).toBe(false);
    expect(filled.filled).toBe(0);
  });

  test("recognises the confirmation step only when the flow finished", async () => {
    const confirmed = await driver.open(`${tenant.url}/apply/confirmation`);

    expect(await readWorkdayConfirmation(confirmed)).toBe(true);

    const unfinished = await driver.open(`${tenant.url}/apply/application`);

    expect(await readWorkdayConfirmation(unfinished)).toBe(false);
  });

  test("keeps the registered selector in step with the fixture", () => {
    expect(workdayAdapter.formSelector).toBe(WORKDAY_FORM_SELECTOR);
    expect(tenant.state.formLoads).toBeGreaterThan(0);
  });
});
