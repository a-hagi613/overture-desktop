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
import { pinpointAdapter } from "@overture/engine/ats/pinpoint/adapter";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The Pinpoint fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): the server-rendered form the reader parses is
 * the form the filler and verifier meet, on the real Camoufox driver. It never clicks Submit.
 */
setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const resumeField: AdapterField = {
  answer: null,
  fieldName: "application_form[application][cv]",
  fieldType: "file",
  label: "Resume",
  options: [],
  required: true,
};

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "application_form[application][first_name]",
    fieldType: "text",
    label: "First name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "application_form[application][last_name]",
    fieldType: "text",
    label: "Last name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "application_form[application][email]",
    fieldType: "email",
    label: "Email",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "application_form[application][phone]",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: "https://example.test/jane-doe",
    fieldName: "application_form[application][linkedin_url]",
    fieldType: "url",
    label: "LinkedIn",
    options: [],
    required: false,
  },
  {
    answer: "I would like to join the sample team.",
    fieldName: "application_form[application][cover_letter]",
    fieldType: "textarea",
    label: "Cover letter",
    options: [],
    required: false,
  },
  {
    answer: "Yes",
    fieldName: "application_form[application][answers][148281]",
    fieldType: "radio",
    label: "Are you authorised to work in Canada?",
    options: ["Yes", "No"],
    required: true,
  },
  resumeField,
];

describeBrowser("§10.2 Pinpoint fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("pinpoint");
    profileDir = mkdtempSync(join(tmpdir(), "overture-pinpoint-"));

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
          fieldName: "application_form[application][cv]",
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${board.url}${FIXTURE_PAGES.pinpoint[page]}`,
  });

  test("fills the application form, uploads the resume and verifies cleanly", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await pinpointAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await pinpointAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(
      await page
        .locator("#application_form_application_first_name")
        .inputValue(),
    ).toBe("Jane");
    expect(await page.locator("#work_auth_yes").isChecked()).toBe(true);
    expect(
      await page
        .locator("#application_form_application_cv")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(await page.locator("#newsletter_email").inputValue()).toBe("");
    expect(board.state.submissions).toBe(0);
  });

  test("fills a select, a checkbox group and a conditional question", async () => {
    const customFields: readonly AdapterField[] = [
      {
        answer: "Jane",
        fieldName: "application_form[application][first_name]",
        fieldType: "text",
        label: "First name",
        options: [],
        required: true,
      },
      {
        answer: "Yes",
        fieldName: "application_form[application][answers][148301]",
        fieldType: "select",
        label: "Will you relocate for this role?",
        options: ["Yes", "No"],
        required: false,
      },
      {
        answer: "TypeScript, SQL",
        fieldName: "application_form[application][answers][148302]",
        fieldType: "multiselect",
        label: "Which tools do you use?",
        options: ["TypeScript", "SQL", "Figma"],
        required: false,
      },
      {
        answer: "Vancouver",
        fieldName: "application_form[application][answers][148303]",
        fieldType: "text",
        label: "Where would you relocate to?",
        options: [],
        required: false,
      },
      resumeField,
    ];

    const plan = planFor("custom", customFields);
    const page = await driver.open(plan.url);

    expect((await pinpointAdapter.fill(page, plan)).failures).toEqual([]);

    const verified = await pinpointAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(await page.locator("#skills_ts").isChecked()).toBe(true);
    expect(await page.locator("#skills_figma").isChecked()).toBe(false);
    expect(await page.locator("#relocate_to").isHidden()).toBe(false);
    expect(await page.locator("#relocate_to").inputValue()).toBe("Vancouver");
  });

  test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await pinpointAdapter.fill(page, plan);

    const changed = [...plan.fields];

    const index = changed.findIndex((field) =>
      (field.fieldName ?? "").endsWith("[first_name]"),
    );

    const first = changed[index];

    if (first === undefined) {
      throw new Error("the fixture plan has no first-name field");
    }

    changed[index] = { ...first, answer: "Grace" };

    const verified = await pinpointAdapter.verify(page, {
      ...plan,
      fields: changed,
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find((candidate) =>
        (candidate.fieldName ?? "").endsWith("[first_name]"),
      )?.kind,
    ).toBe("value_mismatch");
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 1), false);
    const page = await driver.open(plan.url);

    await pinpointAdapter.fill(page, plan);

    expect((await pinpointAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "hcaptcha",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.pinpoint.confirmation}`,
    );

    expect(await pinpointAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
