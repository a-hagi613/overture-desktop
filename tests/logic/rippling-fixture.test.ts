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
import { ripplingAdapter } from "@overture/engine/ats/rippling/adapter";
import { readRipplingQuestions } from "@overture/engine/ats/rippling/reader";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The Rippling fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): Rippling's form exists only after its
 * JavaScript runs, so this suite covers its browser read as well as fill, diff, captcha and confirmation on the
 * real Camoufox driver. It never clicks Submit.
 */
setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const resumeField: AdapterField = {
  answer: null,
  fieldName: "resume",
  fieldType: "file",
  label: "Résumé",
  options: [],
  required: true,
};

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "fld_first_name",
    fieldType: "text",
    label: "First name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "fld_last_name",
    fieldType: "text",
    label: "Last name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "fld_email",
    fieldType: "email",
    label: "Email",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "fld_phone_number",
    fieldType: "phone",
    label: "Phone number",
    options: [],
    required: true,
  },
  {
    answer: "Canada",
    fieldName: "fld_country",
    fieldType: "select",
    label: "Country",
    options: ["Canada", "United Kingdom", "United States"],
    required: false,
  },
  {
    answer: "Yes",
    fieldName: "workAuth",
    fieldType: "radio",
    label: "Are you legally authorised to work in Canada?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    answer: "TypeScript, SQL",
    fieldName: "skills",
    fieldType: "multiselect",
    label: "Which tools do you use?",
    options: ["TypeScript", "SQL", "Figma"],
    required: false,
  },
  resumeField,
];

describeBrowser("§10.2 Rippling fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("rippling");
    profileDir = mkdtempSync(join(tmpdir(), "overture-rippling-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await board.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  const planFor = (
    page: "apply" | "custom" | "captcha" | "confirmation",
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
    url: `${board.url}${FIXTURE_PAGES.rippling[page]}`,
  });

  test("reads the rendered form over the browser when HTTP cannot see it", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.rippling.apply}`,
    );

    const questions = await readRipplingQuestions(page);

    expect(questions.map((question) => question.fieldName)).toEqual([
      "resume",
      "fld_first_name",
      "fld_last_name",
      "fld_email",
      "fld_phone_number",
      "fld_current_company",
      "fld_country",
      "workAuth",
      "skills",
      "cover_letter",
    ]);
    expect(questions[1]).toMatchObject({
      fieldType: "text",
      label: "First name",
      required: true,
    });
    expect(questions[3]).toMatchObject({ fieldType: "text", label: "Email" });
    expect(
      questions.find((question) => question.fieldName === "workAuth"),
    ).toMatchObject({
      fieldType: "radio",
      label: "Are you legally authorised to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    });
    expect(
      questions.find((question) => question.fieldName === "resume"),
    ).toMatchObject({
      fieldType: "file",
      label: "Résumé",
      required: true,
    });
    expect(
      questions.find((question) => question.fieldName === "cover_letter"),
    ).toMatchObject({
      fieldType: "file",
      label: "Cover letter",
      required: false,
    });
  });

  test("fills the form, its combobox and the resume, and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await ripplingAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await ripplingAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(
      await page.locator("[data-testid='input-first_name']").inputValue(),
    ).toBe("Jane");
    expect(
      await page
        .locator("[data-testid='input-select-search-input']")
        .inputValue(),
    ).toBe("Canada");
    expect(await page.locator("#skills_ts").isChecked()).toBe(true);
    expect(await page.locator("#skills_sql").isChecked()).toBe(true);
    expect(await page.locator("#skills_figma").isChecked()).toBe(false);
    expect(
      await page
        .locator("[data-testid='input-resume']")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(await page.locator("#newsletter_email").inputValue()).toBe("");
    expect(board.state.submissions).toBe(0);
  });

  test("fills a select, a radio group and a conditional question", async () => {
    const customFields: readonly AdapterField[] = [
      {
        answer: "Jane",
        fieldName: "firstName",
        fieldType: "text",
        label: "First Name",
        options: [],
        required: true,
      },
      {
        answer: "Bachelor's Degree",
        fieldName: "educationLevel",
        fieldType: "select",
        label: "Highest education",
        options: ["College Diploma", "Bachelor's Degree", "Master's Degree"],
        required: false,
      },
      {
        answer: "Remote",
        fieldName: "arrangement",
        fieldType: "radio",
        label: "Which arrangement do you prefer?",
        options: ["Remote", "Office"],
        required: false,
      },
      {
        answer: "Vancouver",
        fieldName: "remoteCity",
        fieldType: "text",
        label: "Which city would you work from?",
        options: [],
        required: false,
      },
      resumeField,
    ];

    const plan = planFor("custom", customFields);
    const page = await driver.open(plan.url);

    expect((await ripplingAdapter.fill(page, plan)).failures).toEqual([]);

    const verified = await ripplingAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(await page.locator("#remoteCity").isHidden()).toBe(false);
    expect(await page.locator("#remoteCity").inputValue()).toBe("Vancouver");
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await ripplingAdapter.fill(page, plan);

    const changed = [...plan.fields];

    const index = changed.findIndex(
      (field) => field.fieldName === "fld_last_name",
    );

    const last = changed[index];

    if (last === undefined) {
      throw new Error("the fixture plan has no last-name field");
    }

    changed[index] = { ...last, answer: "Example" };

    const verified = await ripplingAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find(
        (candidate) => candidate.fieldName === "fld_last_name",
      )?.kind,
    ).toBe("value_mismatch");
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 1), false);
    const page = await driver.open(plan.url);

    await ripplingAdapter.fill(page, plan);

    expect((await ripplingAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "turnstile",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.rippling.confirmation}`,
    );

    expect(await ripplingAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
