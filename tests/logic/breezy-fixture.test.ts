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
import { breezyAdapter } from "@overture/engine/ats/breezy/adapter";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The Breezy fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): the questionnaire the reader parses is the one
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
    fieldName: "5f0ad0d4c1a2b3",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "5f0ad0d4c1a2c4",
    fieldType: "text",
    label: "Last Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "5f0ad0d4c1a2d5",
    fieldType: "email",
    label: "Email",
    options: [],
    required: true,
  },
  {
    answer: "Yes",
    fieldName: "8cb2cdf5b5e901",
    fieldType: "select",
    label: "Are you currently located in the sample area?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    answer: "Yes",
    fieldName: "b8c4719e8d1501",
    fieldType: "radio",
    label: "Are you able to work from the office?",
    options: ["Yes", "No"],
    required: false,
  },
  {
    answer: "https://example.test/portfolio",
    fieldName: "d0cd5b667ddc01",
    fieldType: "text",
    label: "Link to your website or portfolio",
    options: [],
    required: false,
  },
  {
    answer: "I would like to join the sample team.",
    fieldName: "a1b2c3d4e5f601",
    fieldType: "textarea",
    label: "Anything else we should know?",
    options: [],
    required: false,
  },
  {
    answer: null,
    fieldName: "b7a1d5b1c20101",
    fieldType: "file",
    label: "Resume",
    options: [],
    required: true,
  },
];

describeBrowser("§10.2 Breezy fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("breezy");
    profileDir = mkdtempSync(join(tmpdir(), "overture-breezy-"));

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
          fieldName: "b7a1d5b1c20101",
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${board.url}${FIXTURE_PAGES.breezy[page]}`,
  });

  test("fills the questionnaire, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await breezyAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await breezyAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(await page.locator("#q-8cb2cdf5b5e901").inputValue()).toBe("Yes");
    expect(await page.locator("#q-b8c4719e8d1501_yes").isChecked()).toBe(true);
    expect(await page.locator("#q-a1b2c3d4e5f601").inputValue()).toBe(
      "I would like to join the sample team.",
    );
    expect(
      await page
        .locator("#q-b7a1d5b1c20101")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(board.state.submissions).toBe(0);
  });

  test("fills the live form's named base controls and section questions", async () => {
    const liveFields: readonly AdapterField[] = [
      {
        answer: "Jane",
        fieldName: "cName",
        fieldType: "text",
        label: "Full Name",
        options: [],
        required: true,
      },
      {
        answer: "jane.doe@example.test",
        fieldName: "cEmail",
        fieldType: "email",
        label: "Email Address",
        options: [],
        required: true,
      },
      {
        answer: "+1 555 0100",
        fieldName: "cPhoneNumber",
        fieldType: "phone",
        label: "Phone Number",
        options: [],
        required: false,
      },
      {
        answer: "12 Sample Street",
        fieldName: "cAddress",
        fieldType: "text",
        label: "Address",
        options: [],
        required: false,
      },
      {
        answer: "Sampleville, ON",
        fieldName: "cLocation",
        fieldType: "select",
        label: "Which location are you applying for",
        options: ["Sampleville, ON", "Exampletown, QC"],
        required: true,
      },
      {
        answer: "Senior sample engineer.",
        fieldName: "cSummary",
        fieldType: "textarea",
        label: "Experience Summary",
        options: [],
        required: false,
      },
      {
        answer: "I would like to join the sample team.",
        fieldName: "cCoverLetter",
        fieldType: "textarea",
        label: "Cover Letter",
        options: [],
        required: false,
      },
      {
        answer: "Sample language.",
        fieldName: "section_1723655814799_question_0",
        fieldType: "text",
        label: "What is your sample language proficiency?",
        options: [],
        required: true,
      },
      {
        answer: "Next sample month",
        fieldName: "section_1723655814799_question_1",
        fieldType: "text",
        label: "What is your desired sample start date?",
        options: [],
        required: true,
      },
      {
        answer: "No",
        fieldName: "section_1723655814799_question_2",
        fieldType: "radio",
        label: "Will you require sample sponsorship?",
        options: ["Yes", "No"],
        required: true,
      },
      {
        answer: "Remote",
        fieldName: "section_1723655814799_question_3",
        fieldType: "select",
        label: "Which sample arrangement do you prefer?",
        options: ["On-site", "Remote"],
        required: true,
      },
      {
        answer: "Job board",
        fieldName: "section_1723655814799_question_4",
        fieldType: "text",
        label: "How did you hear about this sample role?",
        options: [],
        required: false,
      },
    ];

    const plan: AdapterPlan = {
      fields: liveFields,
      resume: {
        bytes: RESUME_BYTES,
        fieldName: "cResume",
        filename: "jane-doe-resume.pdf",
      },
      url: `${board.url}/p/105-sample-live-analyst/apply`,
    };

    const page = await driver.open(plan.url);
    const filled = await breezyAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(13);

    const verified = await breezyAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(await page.locator("select[name='cLocation']").inputValue()).toBe(
      "0",
    );
    expect(await page.locator("#sample-sponsor-no").isChecked()).toBe(true);
    expect(board.state.submissions).toBe(0);
  });

  test("opens the posting's /apply URL when the plan carries the posting", async () => {
    const page = await driver.open(`${board.url}/p/101-sample-feature-analyst`);

    const plan: AdapterPlan = {
      ...planFor("apply", standardFields),
      url: `${board.url}/p/101-sample-feature-analyst`,
    };

    const filled = await breezyAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(new URL(page.url()).pathname).toBe(FIXTURE_PAGES.breezy.apply);
    expect(await breezyAdapter.verify(page, plan)).toMatchObject({
      outcome: "ok",
      problems: [],
    });
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await breezyAdapter.fill(page, plan);

    const changed = [...plan.fields];

    const index = changed.findIndex(
      (field) => field.fieldName === "5f0ad0d4c1a2d5",
    );

    const email = changed[index];

    if (email === undefined) {
      throw new Error("the fixture plan has no email field");
    }

    changed[index] = { ...email, answer: "someone.else@example.test" };

    const verified = await breezyAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find(
        (candidate) => candidate.fieldName === "5f0ad0d4c1a2d5",
      )?.kind,
    ).toBe("value_mismatch");
  });

  test("reports a required field the plan never covered", async () => {
    const plan = planFor(
      "apply",
      [
        {
          answer: "Jane",
          fieldName: "5f0ad0d4c1a2b3",
          fieldType: "text",
          label: "First Name",
          options: [],
          required: true,
        },
      ],
      false,
    );

    const page = await driver.open(plan.url);

    await breezyAdapter.fill(page, plan);

    const verified = await breezyAdapter.verify(page, plan);

    expect(verified.outcome).toBe("needs_review");
    expect(
      verified.problems.find(
        (candidate) =>
          candidate.kind === "unexpected_required" &&
          candidate.label === "Last Name",
      )?.unexpected,
    ).toBe(true);
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 3), false);
    const page = await driver.open(plan.url);

    await breezyAdapter.fill(page, plan);

    expect((await breezyAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "recaptcha",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.breezy.confirmation}`,
    );

    expect(await breezyAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
