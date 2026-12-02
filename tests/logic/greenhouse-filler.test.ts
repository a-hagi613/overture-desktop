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
import type { AdapterPlan, AdapterField } from "@overture/engine/ats";
import {
  greenhouseAdapter,
  readGreenhouseConfirmation,
} from "@overture/engine/ats/greenhouse/adapter";
import { greenhouseBoardUrl } from "@overture/engine/ats/greenhouse/board-url";

import type { GreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import { startGreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";

/**
 * The Greenhouse fixture suite (S4, `docs/SPEC.md` §10.2–§10.5, §20): read → fill → verify against local
 * PII-free forms with the real Camoufox driver. It never clicks Submit; the fixture board proves that.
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
    fieldName: "phone",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  resumeField,
  {
    answer: "I would like to join the sample team.",
    fieldName: "cover_letter_text",
    fieldType: "textarea",
    label: "Cover Letter",
    options: [],
    required: false,
  },
];

describeBrowser("§10.2 Greenhouse fixture suite", () => {
  let board: GreenhouseFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startGreenhouseFixtureBoard();
    profileDir = mkdtempSync(join(tmpdir(), "overture-greenhouse-"));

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
    token: string,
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
    url: greenhouseBoardUrl({
      atsJobId: token,
      boardToken: "sampleco",
      origin: board.url,
      region: "us",
    }),
  });

  test("fills a standard form, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("7006005001", standardFields);
    const page = await driver.open(plan.url);
    const filled = await greenhouseAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(6);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });

    expect(await page.locator("#first_name").inputValue()).toBe("Jane");
    expect(await page.locator("#last_name").inputValue()).toBe("Doe");
    expect(await page.locator("#email").inputValue()).toBe(
      "jane.doe@example.test",
    );
    expect(await page.locator("#cover_letter_text").inputValue()).toBe(
      "I would like to join the sample team.",
    );
    expect(
      await page
        .locator("#resume")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);

    // §2.8: the adapter fills, it never submits. The fixture board must see no submission at all.
    expect(board.state.submissions).toBe(0);
  });

  test("treats the phone's own country selector as part of the phone, not a question", async () => {
    // A live board splits Phone into a dial-code combobox ("Country") and the number itself. The code is
    // part of the phone answer, never a question of its own (§10.4 must not block on it).
    const fields: readonly AdapterField[] = [
      standardFields[0],
      standardFields[1],
      standardFields[2],
      {
        answer: "+1 555 0100",
        fieldName: "phone",
        fieldType: "phone",
        label: "Phone",
        options: [],
        required: true,
      },
    ].filter((field): field is AdapterField => field !== undefined);

    const plan = planFor("7006005005", fields, false);
    const page = await driver.open(plan.url);

    const filled = await greenhouseAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(await page.locator("#phone").inputValue()).toBe("+1 555 0100");
    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(board.state.submissions).toBe(0);
  });

  test("sees a resume the board took: the upload widget keeps only the file name", async () => {
    // A live board removes its file input once the upload lands and shows the name instead. The pre-submit
    // diff must still see the file, or every real application stops on a form that is actually complete.
    const plan = planFor("7006005006", standardFields);
    const page = await driver.open(plan.url);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(board.state.submissions).toBe(0);
  });

  test("reports a resume the board refused instead of claiming it was sent", async () => {
    const plan = planFor("7006005007", standardFields);
    const page = await driver.open(plan.url);

    const filled = await greenhouseAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(
      filled.failures.some((failure) => failure.fieldName === "resume"),
    ).toBe(true);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.outcome).not.toBe("ok");
    expect(board.state.submissions).toBe(0);
  });

  test("does not pair the resume's text alternative with the uploaded file", async () => {
    // The questions API lists Resume/CV as an upload and a text box under one label. The text box is
    // optional and absent once a file is attached; it must never shadow the file the board took.
    const fields: readonly AdapterField[] = [
      ...standardFields,
      {
        answer: null,
        fieldName: "resume_text",
        fieldType: "textarea",
        label: "Resume/CV",
        options: [],
        required: false,
      },
    ];

    const plan = planFor("7006005006", fields);
    const page = await driver.open(plan.url);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("7006005001", standardFields);
    const page = await driver.open(plan.url);

    await greenhouseAdapter.fill(page, plan);

    const changedFields = [...plan.fields];

    const firstIndex = changedFields.findIndex(
      (field) => field.fieldName === "first_name",
    );

    const firstField = changedFields[firstIndex];

    if (firstField === undefined) {
      throw new Error("the fixture plan has no first-name field");
    }

    changedFields[firstIndex] = { ...firstField, answer: "Grace" };

    const verified = await greenhouseAdapter.verify(page, {
      ...plan,
      fields: changedFields,
    });

    expect(verified.outcome).toBe("form_changed");

    const problem = verified.problems.find(
      (candidate) => candidate.fieldName === "first_name",
    );

    expect(problem?.kind).toBe("value_mismatch");
    expect(problem?.unexpected).toBe(false);
  });

  test("fills custom selects, radio groups, checkbox groups and conditional fields", async () => {
    const customFields: readonly AdapterField[] = [
      {
        answer: "Jane",
        fieldName: "first_name",
        fieldType: "text",
        label: "First Name",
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
        answer: "Yes",
        fieldName: "work_auth",
        fieldType: "radio",
        label: "Are you legally authorized to work in Canada?",
        options: ["Yes", "No"],
        required: true,
      },
      {
        answer: "Canada",
        fieldName: "question_country",
        fieldType: "select",
        label: "Country",
        options: ["Canada", "United Kingdom", "United States"],
        required: true,
      },
      {
        answer: "Yes",
        fieldName: "sponsorship",
        fieldType: "radio",
        label: "Will you now or in the future require sponsorship?",
        options: ["Yes", "No"],
        required: true,
      },
      {
        answer: "Work permit",
        fieldName: "visa_type",
        fieldType: "text",
        label: "Which visa type do you require?",
        options: [],
        required: false,
      },
      {
        answer: "TypeScript, SQL",
        fieldName: "skills[]",
        fieldType: "multiselect",
        label: "Which tools do you use?",
        options: ["TypeScript", "SQL", "Figma"],
        required: false,
      },
      {
        answer: "Job board",
        fieldName: "question_hear",
        fieldType: "select",
        label: "How did you hear about us?",
        options: ["Job board", "LinkedIn", "Referral"],
        required: false,
      },
    ];

    const plan = planFor("7006005002", customFields, false);
    const page = await driver.open(plan.url);
    const filled = await greenhouseAdapter.fill(page, plan);

    expect(filled.failures).toEqual([]);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);

    expect(await page.locator("#question_country").inputValue()).toBe("Canada");
    expect(await page.locator("#work_auth_yes").isChecked()).toBe(true);
    expect(await page.locator("#sponsorship_yes").isChecked()).toBe(true);
    expect(await page.locator("#visa_type_wrapper").isHidden()).toBe(false);
    expect(await page.locator("#visa_type").inputValue()).toBe("Work permit");
    expect(await page.locator("#skills_ts").isChecked()).toBe(true);
    expect(await page.locator("#skills_sql").isChecked()).toBe(true);
    expect(await page.locator("#skills_figma").isChecked()).toBe(false);
    expect(await page.locator("#question_hear").inputValue()).toBe("Job board");
  });

  test("reports a missing required field the plan never covered", async () => {
    const plan = planFor(
      "7006005002",
      [
        {
          answer: "Jane",
          fieldName: "first_name",
          fieldType: "text",
          label: "First Name",
          options: [],
          required: true,
        },
      ],
      false,
    );

    const page = await driver.open(plan.url);

    await greenhouseAdapter.fill(page, plan);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.outcome).toBe("needs_review");

    const problem = verified.problems.find(
      (candidate) =>
        candidate.kind === "unexpected_required" &&
        candidate.label === "Are you legally authorized to work in Canada?",
    );

    expect(problem?.unexpected).toBe(true);
  });

  test("resolves a field by its label and reports a control it cannot find", async () => {
    const plan = planFor(
      "7006005001",
      [
        {
          answer: "Jane",
          fieldName: null,
          fieldType: "text",
          label: "First Name",
          options: [],
          required: true,
        },
        {
          answer: "anything",
          fieldName: "does_not_exist",
          fieldType: "text",
          label: "No such question",
          options: [],
          required: true,
        },
        {
          answer: null,
          fieldName: "phone",
          fieldType: "phone",
          label: "Phone",
          options: [],
          required: false,
        },
      ],
      false,
    );

    const page = await driver.open(plan.url);
    const filled = await greenhouseAdapter.fill(page, plan);

    expect(filled.filled).toBe(1);
    expect(filled.skipped).toBe(1);
    expect(filled.failures.map((failure) => failure.fieldName)).toEqual([
      "does_not_exist",
    ]);
    expect(await page.locator("#first_name").inputValue()).toBe("Jane");
  });

  test("ignores the invisible reCAPTCHA badge every live form shows", async () => {
    const plan = planFor("7006005008", standardFields, false);
    const page = await driver.open(plan.url);

    const captcha = await greenhouseAdapter.captcha(page);

    expect(captcha).toEqual({ present: false, provider: null });
  });

  test("detects a visible reCAPTCHA challenge without solving it", async () => {
    const plan = planFor("7006005003", standardFields, false);
    const page = await driver.open(plan.url);

    const captcha = await greenhouseAdapter.captcha(page);

    expect(captcha).toEqual({ present: true, provider: "recaptcha" });
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor(
      "7006005004",
      standardFields.slice(0, 3).filter((field) => field.fieldType !== "file"),
      false,
    );

    const page = await driver.open(plan.url);

    await greenhouseAdapter.fill(page, plan);

    const verified = await greenhouseAdapter.verify(page, plan);

    expect(verified.captcha).toEqual({ present: true, provider: "hcaptcha" });
  });

  test("follows the job page's Apply link once", async () => {
    const plan = planFor("7006005001", standardFields);
    const page = await driver.open(`${board.url}/sampleco/jobs/7006005009`);

    const filled = await greenhouseAdapter.fill(page, plan);
    const verified = await greenhouseAdapter.verify(page, plan);

    expect(filled.formFound).toBe(true);
    expect(verified.outcome).toBe("ok");
    expect(page.url()).toBe(`${board.url}/sampleco/jobs/7006005009/apply`);
  });

  test("reports a page with no form instead of filling nothing", async () => {
    const plan = planFor("7006005001", standardFields);
    const page = await driver.open(`${board.url}/no-form`);

    expect(await greenhouseAdapter.fill(page, plan)).toEqual({
      failures: [],
      filled: 0,
      formFound: false,
      skipped: 0,
    });
    expect((await greenhouseAdapter.verify(page, plan)).outcome).toBe(
      "form_changed",
    );
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}/sampleco/jobs/7006005001/confirmation`,
    );

    expect(
      await readGreenhouseConfirmation(
        page,
        `${board.url}/sampleco/jobs/7006005001`,
      ),
    ).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
