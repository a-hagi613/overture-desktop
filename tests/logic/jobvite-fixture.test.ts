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
import { jobviteAdapter } from "@overture/engine/ats/jobvite/adapter";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

/**
 * The Jobvite fixture suite (P11, `docs/SPEC.md` §10.2–§10.5, §20): the consent gate, the page-level resume
 * control and the board's closed copy, on the real Camoufox driver. It never clicks Submit.
 */
setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const standardFields: readonly AdapterField[] = [
  {
    answer: "Jane",
    fieldName: "input-yNPjYfwD",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "input-yPPjYfwF",
    fieldType: "text",
    label: "Last Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "input-yOPjYfwE",
    fieldType: "email",
    label: "Email Address",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "input-ySPjYfwI",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: "Canada",
    fieldName: "input-yV0qYfw3",
    fieldType: "select",
    label: "Country",
    options: ["United States", "Canada"],
    required: true,
  },
  {
    answer: "Yes",
    fieldName: "yQ4kYfwW",
    fieldType: "radio",
    label: "Are you authorised to work here?",
    options: ["No", "Yes"],
    required: true,
  },
  {
    answer: "English",
    fieldName: "yZ9kYfwL",
    fieldType: "multiselect",
    label: "Which languages do you speak?",
    options: ["English", "French"],
    required: false,
  },
  {
    answer: "I would like to join the sample team.",
    fieldName: "input-yA1kYfwM",
    fieldType: "textarea",
    label: "Anything else we should know?",
    options: [],
    required: false,
  },
  {
    answer: "Yes",
    fieldName: "f0",
    fieldType: "radio",
    label: "Are you willing to complete a background check?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    answer: "Sample University",
    fieldName: "input-f1",
    fieldType: "text",
    label: "University Attended",
    options: [],
    required: false,
  },
  {
    answer: "2026-12-15",
    fieldName: "input-date8",
    fieldType: "date",
    label: "Earliest start date",
    options: [],
    required: true,
  },
];

describeBrowser("§10.2 Jobvite fixture suite", () => {
  let board: BundleFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    board = await startBundleFixtureBoard("jobvite");
    profileDir = mkdtempSync(join(tmpdir(), "overture-jobvite-"));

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
    page: "apply" | "custom" | "captcha" | "confirmation" | "jobPage",
    fields: readonly AdapterField[],
    withResume = true,
  ): AdapterPlan => ({
    fields,
    resume: withResume
      ? {
          bytes: RESUME_BYTES,
          fieldName: null,
          filename: "jane-doe-resume.pdf",
        }
      : null,
    url: `${board.url}${FIXTURE_PAGES.jobvite[page]}`,
  });

  test("accepts the consent gate, fills the form and uploads the resume", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);
    const filled = await jobviteAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(12);

    const verified = await jobviteAdapter.verify(page, plan);

    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha).toEqual({ present: false, provider: null });
    expect(await page.locator("#applyForm").isVisible()).toBe(true);
    expect(await page.locator("#input-yNPjYfwD").inputValue()).toBe("Jane");
    expect(await page.locator("#work_no").isChecked()).toBe(true);
    expect(await page.locator("#bg_yes").isChecked()).toBe(true);
    expect(await page.locator("#lang_en").isChecked()).toBe(true);
    expect(await page.locator("#lang_fr").isChecked()).toBe(false);
    expect(await page.locator("#input-date8").inputValue()).toBe("2026-12-15");
    expect(
      await page
        .locator("#file-input-0")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);
    expect(board.state.submissions).toBe(0);
  });

  test("diffs the page-level resume control outside the form (§10.4)", async () => {
    const plan = planFor("apply", standardFields);
    const page = await driver.open(plan.url);

    await jobviteAdapter.fill(page, plan);

    const verified = await jobviteAdapter.verify(page, {
      ...plan,
      resume: {
        bytes: RESUME_BYTES,
        fieldName: null,
        filename: "someone-else-resume.pdf",
      },
    });

    expect(verified.outcome).toBe("form_changed");
    expect(
      verified.problems.find((candidate) => candidate.kind === "file_mismatch")
        ?.label,
    ).toBe("Resume");
  });

  test("refuses a posting the board has closed", async () => {
    const plan = planFor("jobPage", standardFields);

    const page = await driver.open(plan.url);

    expect(await jobviteAdapter.fill(page, plan)).toEqual({
      failures: [],
      filled: 0,
      formFound: false,
      skipped: 0,
    });
  });

  test("detects a captcha without solving it (§10.5)", async () => {
    const plan = planFor("captcha", standardFields.slice(0, 1), false);
    const page = await driver.open(plan.url);

    await jobviteAdapter.fill(page, plan);

    expect((await jobviteAdapter.verify(page, plan)).captcha).toEqual({
      present: true,
      provider: "hcaptcha",
    });
  });

  test("reads the confirmation page after a submit (§10.2)", async () => {
    const page = await driver.open(
      `${board.url}${FIXTURE_PAGES.jobvite.confirmation}`,
    );

    expect(await jobviteAdapter.confirmation(page, page.url())).toBe(true);
    expect(board.state.confirmationLoads).toBeGreaterThan(0);
    expect(board.state.submissions).toBe(0);
  });
});
