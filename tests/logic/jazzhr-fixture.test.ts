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
import { jazzhrAdapter } from "@overture/engine/ats/jazzhr/adapter";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The JazzHR fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): the hosted form the reader parses is the form
 * the filler and verifier meet, on the real Camoufox driver. It never clicks Submit.
 */
setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "resumator-firstname-value",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "resumator-lastname-value",
    fieldType: "text",
    label: "Last Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "resumator-email-value",
    fieldType: "text",
    label: "Email Address",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "resumator-phone-value",
    fieldType: "text",
    label: "Phone",
    options: [],
    required: true,
  },
  {
    answer: "I would like to join the sample team.",
    fieldName: "resumator-coverletter-value",
    fieldType: "textarea",
    label: "Cover Letter",
    options: [],
    required: false,
  },
  {
    answer: "Yes",
    fieldName: "resumator-license-value",
    fieldType: "select",
    label: "Do you have a valid driver's license?",
    options: ["No answer", "Yes", "No"],
    required: true,
  },
  {
    answer: "Bachelor's Degree",
    fieldName: "resumator-questionnaire[1433406]",
    fieldType: "select",
    label: "What is the highest level of completed education you hold?",
    options: [
      "-- No answer --",
      "High School/GED",
      "College Diploma",
      "Bachelor's Degree",
      "Master's Degree",
    ],
    required: false,
  },
  {
    answer: "Sample analytics tool and SQL.",
    fieldName: "resumator-questionnaire[1433420]",
    fieldType: "textarea",
    label: "Which analytics tools have you used in a professional role?",
    options: [],
    required: false,
  },
  {
    answer: null,
    fieldName: "resumator-resume-value",
    fieldType: "file",
    label: "Resume",
    options: [],
    required: true,
  },
];

describeBrowser("§10.2 JazzHR fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("jazzhr");
    profileDir = mkdtempSync(join(tmpdir(), "overture-jazzhr-"));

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
          fieldName: "resumator-resume-value",
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${board.url}${FIXTURE_PAGES.jazzhr[page]}`,
  });

  test("fills the hosted form, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await jazzhrAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(9);

    const verified = await jazzhrAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(await page.locator("#resumator-firstname-value").inputValue()).toBe(
      "Jane",
    );
    expect(
      await page
        .locator("#resumator-questionnaire-q1433406")
        .evaluate((select) =>
          select instanceof HTMLSelectElement
            ? select.selectedOptions[0]?.textContent
            : null,
        ),
    ).toBe("Bachelor's Degree");
    expect(
      await page
        .locator("#resumator-resume-value")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(board.state.submissions).toBe(0);
  });

  test("fills a radio group, a checkbox group and a conditional question", async () => {
    const customFields: readonly AdapterField[] = [
      {
        answer: "Jane",
        fieldName: "resumator-firstname-value",
        fieldType: "text",
        label: "First Name",
        options: [],
        required: true,
      },
      {
        answer: "Yes",
        fieldName: "resumator-questionnaire[1433410]",
        fieldType: "radio",
        label: "Are you legally authorised to work in Canada?",
        options: ["Yes", "No"],
        required: true,
      },
      {
        answer: "Work permit",
        fieldName: "resumator-questionnaire[1433411]",
        fieldType: "text",
        label: "Which visa type do you hold?",
        options: [],
        required: false,
      },
      {
        answer: "TypeScript, SQL",
        fieldName: "resumator-questionnaire[1433412]",
        fieldType: "multiselect",
        label: "Which tools do you use?",
        options: ["TypeScript", "SQL", "Figma"],
        required: false,
      },
      {
        answer: null,
        fieldName: "resumator-resume-value",
        fieldType: "file",
        label: "Resume",
        options: [],
        required: true,
      },
    ];

    const plan = planFor("custom", customFields);
    const page = await driver.open(plan.url);
    const filled = await jazzhrAdapter.fill(page, plan);

    expect(filled.failures).toEqual([]);

    const verified = await jazzhrAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(await page.locator("#work_auth_yes").isChecked()).toBe(true);
    expect(await page.locator("#visa_type").isHidden()).toBe(false);
    expect(await page.locator("#visa_type").inputValue()).toBe("Work permit");
    expect(await page.locator("#skills_ts").isChecked()).toBe(true);
    expect(await page.locator("#skills_figma").isChecked()).toBe(false);
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await jazzhrAdapter.fill(page, plan);

    const changed = [...plan.fields];

    const index = changed.findIndex(
      (field) => field.fieldName === "resumator-email-value",
    );

    const email = changed[index];

    if (email === undefined) {
      throw new Error("the fixture plan has no email field");
    }

    changed[index] = { ...email, answer: "someone.else@example.test" };

    const verified = await jazzhrAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find(
        (candidate) => candidate.fieldName === "resumator-email-value",
      )?.kind,
    ).toBe("value_mismatch");
  });

  test("reports a file the page no longer holds (§10.4 file mismatch)", async () => {
    const plan = planFor("apply", standardFields, false);
    const page = await driver.open(plan.url);

    await jazzhrAdapter.fill(page, plan);

    const verified = await jazzhrAdapter.verify(page, {
      ...plan,
      resume: {
        bytes: RESUME_BYTES,
        fieldName: "resumator-resume-value",
        filename: "jane-doe-resume.pdf",
      },
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find(
        (candidate) => candidate.fieldName === "resumator-resume-value",
      )?.kind,
    ).toBe("file_mismatch");
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 1), false);
    const page = await driver.open(plan.url);

    await jazzhrAdapter.fill(page, plan);

    expect((await jazzhrAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "recaptcha",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.jazzhr.confirmation}`,
    );

    expect(await jazzhrAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
