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
import { gemAdapter } from "@overture/engine/ats/gem/adapter";
import { readGemQuestions } from "@overture/engine/ats/gem/reader";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The Gem fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): Gem's form exists only after its JavaScript runs,
 * so this suite covers its browser read as well as fill, diff, captcha and confirmation on the real Camoufox
 * driver. It never clicks Submit.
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
  label: "Resume",
  options: [],
  required: true,
};

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "first_name",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "last_name",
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
    fieldName: "phone_number",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: "Job board",
    fieldName: "hear_about_us",
    fieldType: "select",
    label: "How did you hear about us?",
    options: ["Job board", "LinkedIn", "Referral"],
    required: false,
  },
  {
    answer: "Yes",
    fieldName: "work_auth",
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
  {
    answer: "Yes",
    fieldName: "privacy_consent",
    fieldType: "checkbox",
    label: "I agree to the privacy policy",
    options: [],
    required: true,
  },
];

describeBrowser("§10.2 Gem fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("gem");
    profileDir = mkdtempSync(join(tmpdir(), "overture-gem-"));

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
    url: `${board.url}${FIXTURE_PAGES.gem[page]}`,
  });

  test("reads the rendered form over the browser when HTTP cannot see it", async () => {
    const page = await driver.open(`${board.url}${FIXTURE_PAGES.gem.apply}`);

    const questions = await readGemQuestions(page);

    expect(questions.map((question) => question.fieldName)).toEqual([
      "first_name",
      "last_name",
      "email",
      "phone_number",
      "hear_about_us",
      "work_auth",
      "skills",
      "resume",
      "privacy_consent",
    ]);
    expect(
      questions.find((question) => question.fieldName === "privacy_consent"),
    ).toMatchObject({ fieldType: "checkbox", required: true });
    expect(
      questions.find((question) => question.fieldName === "skills"),
    ).toMatchObject({
      fieldType: "multiselect",
      options: ["TypeScript", "SQL", "Figma"],
    });
  });

  test("fills the form, its consent checkbox and the resume, and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await gemAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(9);

    const verified = await gemAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(await page.locator("#first_name").inputValue()).toBe("Jane");
    expect(await page.locator("#hear_about_us").inputValue()).toBe("Job board");
    expect(await page.locator("#privacy_consent").isChecked()).toBe(true);
    expect(
      await page
        .locator("#resume")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(board.state.submissions).toBe(0);
  });

  test("repairs an answer a re-render cleared before diffing (§10.4)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await gemAdapter.fill(page, plan);

    await page.locator("#privacy_consent").uncheck();

    const verified = await gemAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(await page.locator("#privacy_consent").isChecked()).toBe(true);
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await gemAdapter.fill(page, plan);

    const changed = [...plan.fields];

    const index = changed.findIndex((field) => field.fieldName === "email");

    const email = changed[index];

    if (email === undefined) {
      throw new Error("the fixture plan has no email field");
    }

    changed[index] = { ...email, answer: "someone.else@example.test" };

    const verified = await gemAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find((candidate) => candidate.fieldName === "email")
        ?.kind,
    ).toBe("value_mismatch");
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 1), false);
    const page = await driver.open(plan.url);

    await gemAdapter.fill(page, plan);

    expect((await gemAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "hcaptcha",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.gem.confirmation}`,
    );

    expect(await gemAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
