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
import { bamboohrAdapter } from "@overture/engine/ats/bamboohr/adapter";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The BambooHR fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): read → fill → verify against the local
 * PII-free form with the real Camoufox driver. It never clicks Submit; the fixture board proves that.
 */
setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const resumeField: AdapterField = {
  answer: null,
  fieldName: "resumeFileId",
  fieldType: "file",
  label: "Resume",
  options: [],
  required: true,
};

const standardFields: readonly AdapterField[] = [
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
    fieldName: "phoneNumber",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: "Toronto",
    fieldName: "city.value",
    fieldType: "text",
    label: "City",
    options: [],
    required: false,
  },
  {
    answer: "Canada",
    fieldName: "countryId.value",
    fieldType: "select",
    label: "Country",
    options: ["Canada", "United Kingdom", "United States"],
    required: true,
  },
  resumeField,
  {
    answer: "Sample analytics tool",
    fieldName: "customQuestionAnswers.short_496",
    fieldType: "text",
    label: "Which product analytics tool do you use most?",
    options: [],
    required: false,
  },
  {
    answer: "Job board",
    fieldName: "customQuestionAnswers.dropdown_497",
    fieldType: "select",
    label: "How did you hear about us?",
    options: ["Job board", "LinkedIn", "Referral"],
    required: false,
  },
];

describeBrowser("§10.2 BambooHR fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("bamboohr");
    profileDir = mkdtempSync(join(tmpdir(), "overture-bamboohr-"));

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
    page: "apply" | "jobPage" | "custom" | "captcha" | "confirmation",
    fields: readonly AdapterField[],
    withResume = true,
  ): AdapterPlan => ({
    fields,
    resume: withResume
      ? {
          bytes: RESUME_BYTES,
          fieldName: "resumeFileId",
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${board.url}${FIXTURE_PAGES.bamboohr[page]}`,
  });

  test("fills the application form, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await bamboohrAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(9);

    const verified = await bamboohrAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });

    expect(await page.locator("#firstName").inputValue()).toBe("Jane");
    expect(await page.locator("#lastName").inputValue()).toBe("Doe");
    expect(await page.locator("#email").inputValue()).toBe(
      "jane.doe@example.test",
    );
    expect(await page.locator("#countryId").inputValue()).toBe("Canada");
    expect(
      await page.locator("#customQuestionAnswers_dropdown_497").inputValue(),
    ).toBe("Job board");
    expect(
      await page
        .locator("#resumeFileId")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);

    // §2.8: the adapter fills, it never submits. The fixture board must see no submission at all.
    expect(board.state.submissions).toBe(0);
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await bamboohrAdapter.fill(page, plan);

    const changed = [...plan.fields];
    const index = changed.findIndex((field) => field.fieldName === "firstName");
    const first = changed[index];

    if (first === undefined) {
      throw new Error("the fixture plan has no first-name field");
    }

    changed[index] = { ...first, answer: "Grace" };

    const verified = await bamboohrAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");

    const problem = verified.problems.find(
      (candidate) => candidate.fieldName === "firstName",
    );

    expect(problem?.kind).toBe("value_mismatch");
    expect(problem?.unexpected).toBe(false);
  });

  test("fills selects, checkbox groups and a conditional field", async () => {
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
        fieldName: "customQuestionAnswers.dropdown_501",
        fieldType: "select",
        label: "Highest completed education",
        options: ["College Diploma", "Bachelor's Degree", "Master's Degree"],
        required: true,
      },
      {
        answer: "TypeScript, SQL",
        fieldName: "customQuestionAnswers.multiselect_502",
        fieldType: "multiselect",
        label: "Which tools do you use?",
        options: ["TypeScript", "SQL", "Figma"],
        required: false,
      },
      {
        answer: "Product design",
        fieldName: "customQuestionAnswers.short_503",
        fieldType: "text",
        label: "Which field was your bachelor's degree in?",
        options: [],
        required: false,
      },
      resumeField,
    ];

    const plan = planFor("custom", customFields);
    const page = await driver.open(plan.url);
    const filled = await bamboohrAdapter.fill(page, plan);

    expect(filled.failures).toEqual([]);

    const verified = await bamboohrAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(await page.locator("#skills_ts").isChecked()).toBe(true);
    expect(await page.locator("#skills_sql").isChecked()).toBe(true);
    expect(await page.locator("#skills_figma").isChecked()).toBe(false);
    expect(await page.locator("#degree_field").isHidden()).toBe(false);
    expect(await page.locator("#degree_field").inputValue()).toBe(
      "Product design",
    );
  });

  test("reports a required field the plan never covered", async () => {
    const plan = planFor(
      "apply",
      [
        {
          answer: "Jane",
          fieldName: "firstName",
          fieldType: "text",
          label: "First Name",
          options: [],
          required: true,
        },
      ],
      false,
    );

    const page = await driver.open(plan.url);

    await bamboohrAdapter.fill(page, plan);

    const verified = await bamboohrAdapter.verify(page, plan);

    expect(verified.outcome).toBe("needs_review");

    const problem = verified.problems.find(
      (candidate) =>
        candidate.kind === "unexpected_required" &&
        candidate.label === "Last Name",
    );

    expect(problem?.unexpected).toBe(true);
  });

  test("follows the careers page's Apply button before filling", async () => {
    const plan = planFor(
      "jobPage",
      standardFields.filter((field) =>
        ["firstName", "email"].includes(field.fieldName ?? ""),
      ),
    );

    const page = await driver.open(plan.url);
    const filled = await bamboohrAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(await page.locator("#applicationForm").isVisible()).toBe(true);
    expect(await bamboohrAdapter.verify(page, plan)).toMatchObject({
      outcome: "ok",
      problems: [],
    });
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 2), false);
    const page = await driver.open(plan.url);

    await bamboohrAdapter.fill(page, plan);

    const verified = await bamboohrAdapter.verify(page, plan);

    expect(verified.captcha).toEqual({ present: true, provider: "hcaptcha" });
  });

  test("reports a page with no form instead of filling nothing", async () => {
    const plan = {
      ...planFor("apply", standardFields),
      url: `${board.url}/careers/999`,
    };

    const page = await driver.open(plan.url);

    expect(await bamboohrAdapter.fill(page, plan)).toEqual({
      failures: [],
      filled: 0,
      formFound: false,
      skipped: 0,
    });
    expect((await bamboohrAdapter.verify(page, plan)).outcome).toBe(
      "form_changed",
    );
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.bamboohr.confirmation}`,
    );

    expect(await bamboohrAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
