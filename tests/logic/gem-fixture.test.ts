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
import type { Page } from "playwright-core";

/**
 * The Gem fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): Gem's form opens in a modal from the job page
 * and carries no control names, so this suite covers its browser read as well as label-based fill, diff, captcha
 * and confirmation on the real Camoufox driver. It never clicks Submit.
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
  required: false,
};

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "first_name",
    fieldType: "text",
    label: "First name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "last_name",
    fieldType: "text",
    label: "Last name",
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
    answer: "https://www.linkedin.com/in/example",
    fieldName: "linkedin_url",
    fieldType: "url",
    label: "LinkedIn URL",
    options: [],
    required: true,
  },
  {
    answer: "Toronto",
    fieldName: "location",
    fieldType: "text",
    label: "Location",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "phone_number",
    fieldType: "phone",
    label: "Phone number",
    options: [],
    required: false,
  },
  resumeField,
];

/**
 * The control of the one live-shaped field whose label starts with the given text.
 * @param page The page holding the rendered form.
 * @param label The field label to find.
 * @returns The field's first input.
 */
function fieldInput(page: Page, label: string) {
  return page
    .locator("div[class*='flex-30']")
    .filter({ hasText: label })
    .locator("input")
    .first();
}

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

  test("opens the modal and reads the rendered form over the browser when HTTP cannot see it", async () => {
    const page = await driver.open(`${board.url}${FIXTURE_PAGES.gem.apply}`);

    const questions = await readGemQuestions(page);

    expect(questions.map((question) => question.fieldName)).toEqual([
      "first_name",
      "last_name",
      "email",
      "linkedin_url",
      "location",
      "resume",
      "phone_number",
      "cover_letter",
    ]);
    expect(questions[0]).toMatchObject({
      fieldType: "text",
      label: "First name",
      required: true,
    });
    expect(questions[2]).toMatchObject({ fieldType: "text", label: "Email" });
    expect(
      questions.find((question) => question.fieldName === "resume"),
    ).toMatchObject({ fieldType: "file", label: "Resume", required: false });
    expect(
      questions.find((question) => question.fieldName === "cover_letter"),
    ).toMatchObject({
      fieldType: "file",
      label: "Cover letter",
      required: false,
    });
  });

  test("fills the label-only form and the resume, and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await gemAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(7);

    const verified = await gemAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(await fieldInput(page, "First name").inputValue()).toBe("Jane");
    expect(await fieldInput(page, "Email").inputValue()).toBe(
      "jane.doe@example.test",
    );
    expect(await fieldInput(page, "Location").inputValue()).toBe("Toronto");
    expect(
      await fieldInput(page, "Resume").evaluate((input) =>
        input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
      ),
    ).toBe(1);
    expect(board.state.submissions).toBe(0);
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
