import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import type { AdapterField, AdapterPlan } from "@overture/engine/ats";
import { careerplugAdapter } from "@overture/engine/ats/careerplug/adapter";
import { readCareerplugFormHtml } from "@overture/engine/ats/careerplug/reader";
import { recruiteeAdapter } from "@overture/engine/ats/recruitee/adapter";
import {
  fetchRecruiteeForm,
  readRecruiteeFormHtml,
} from "@overture/engine/ats/recruitee/reader";
import type { FormFetcher } from "@overture/engine/ats/portal/questions";
import { SUBMIT_GUARD_SCRIPT } from "@overture/engine/proofs/s1-fill-only";

import type { AtsFixtureBoard } from "./ats-fixture-server.ts";
import { startAtsFixtureBoard } from "./ats-fixture-server.ts";

/**
 * The live-markup regressions from issue #155 for the first bundle: Breezy (its own suite), Recruitee's form on
 * the posting page, and CareerPlug's `#new_app` form. Each fixture mirrors the live control names with invented
 * people, and the browser half proves the filler and verifier meet the same controls. Nothing clicks Submit.
 */
setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const fixtures = join(import.meta.dirname, "..", "..", "fixtures");

const fixtureFile = (family: string, file: string) =>
  readFileSync(join(fixtures, family, file), "utf8");

const field = (
  fieldName: string,
  label: string,
  fieldType: AdapterField["fieldType"],
  answer: string,
  extra: Partial<AdapterField> = {},
): AdapterField => ({
  answer,
  fieldName,
  fieldType,
  label,
  options: [],
  required: false,
  ...extra,
});

describe("§8 Recruitee reads the posting page's live form", () => {
  test("reads the posting first and keeps the /c/new fallback", async () => {
    const requested: string[] = [];

    const fetcher: FormFetcher = async (url) => {
      const path = new URL(url).pathname;
      requested.push(path);

      return await Promise.resolve({
        body: fixtureFile("recruitee", "live.html"),
        status: 200,
        url,
      });
    };

    const read = await fetchRecruiteeForm(
      "https://sample.recruitee.com/o/sample-live-role",
      fetcher,
    );

    expect(requested).toEqual(["/o/sample-live-role"]);
    expect(read?.questions.map((question) => question.fieldName)).toEqual([
      "candidate.name",
      "candidate.email",
      "candidate.phone",
      "candidate.cv",
      "candidate.openQuestionAnswers.7553046.content",
      "candidate.openQuestionAnswers.7553047.flag",
      "candidate.openQuestionAnswers.7553048.content",
      "candidate.agreements.0.consent",
    ]);
  });

  test("reads the live form off the posting HTML", async () => {
    const read = await readRecruiteeFormHtml(
      fixtureFile("recruitee", "live.html"),
    );

    expect(read?.questions[0]).toMatchObject({
      fieldName: "candidate.name",
      label: "Full name",
      required: true,
    });
    expect(read?.questions[3]).toMatchObject({
      fieldName: "candidate.cv",
      fieldType: "file",
      required: true,
    });
    expect(read?.questions[5]).toMatchObject({
      fieldName: "candidate.openQuestionAnswers.7553047.flag",
      fieldType: "radio",
      options: ["Yes", "No"],
    });
    expect(read?.questions.at(-1)).toMatchObject({
      fieldName: "candidate.agreements.0.consent",
      fieldType: "checkbox",
      label: "I agree to the privacy policy and terms",
      required: true,
    });
  });
});

describe("§8 CareerPlug reads the live #new_app form", () => {
  test("reads the live form's applicant and answer controls", async () => {
    const read = await readCareerplugFormHtml(
      fixtureFile("careerplug", "live.html"),
    );

    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "app[applicant_attributes][firstname]",
      "app[applicant_attributes][lastname]",
      "app[applicant_attributes][email]",
      "app[applicant_attributes][phone]",
      "app[applicant_attributes][address]",
      "app[applicant_attributes][city]",
      "app[has_attachments_attributes][0][attachment]",
      "app[has_attachments_attributes][0][name]",
      "app[answer_sets_attributes][0][answer_id]",
      "app[answer_sets_attributes][1][answer_text]",
    ]);
    expect(read.questions[8]).toMatchObject({
      fieldType: "select",
      options: ["Yes", "I will require sponsorship", "No"],
      required: true,
    });
  });
});

describeBrowser("§10.2 live markup fill and verify", () => {
  let recruiteeBoard: AtsFixtureBoard;
  let careerplugBoard: AtsFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    recruiteeBoard = await startAtsFixtureBoard("recruitee", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/o/sample-live-role",
      },
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/o/sample-live-role/c/new",
      },
    ]);

    careerplugBoard = await startAtsFixtureBoard("careerplug", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/jobs/sample-live/apps/new",
      },
    ]);

    profileDir = mkdtempSync(join(tmpdir(), "overture-live-markup-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await recruiteeBoard.close();
    await careerplugBoard.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("fills and verifies Recruitee's form on the posting page", async () => {
    const plan: AdapterPlan = {
      fields: [
        field("candidate.name", "Full name", "text", "Jane Doe", {
          required: true,
        }),
        field(
          "candidate.email",
          "Email address",
          "email",
          "jane.doe@example.test",
          { required: true },
        ),
        field("candidate.phone", "Phone number", "phone", "+1 555 0100", {
          required: true,
        }),
        field(
          "candidate.openQuestionAnswers.7553046.content",
          "Where are you located?",
          "text",
          "Ottawa",
          { required: true },
        ),
        field(
          "candidate.openQuestionAnswers.7553047.flag",
          "Do you have full-time sample availability?",
          "radio",
          "Yes",
          { options: ["Yes", "No"], required: true },
        ),
        field(
          "candidate.openQuestionAnswers.7553048.content",
          "Please describe your sample experience.",
          "textarea",
          "Sample answer.",
          { required: true },
        ),
        field(
          "candidate.agreements.0.consent",
          "I agree to the privacy policy and terms",
          "checkbox",
          "Yes",
          { required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        fieldName: "candidate[cv]",
        filename: "jane-doe-resume.pdf",
      },
      url: `${recruiteeBoard.url}/o/sample-live-role`,
    };

    const page = await driver.open(plan.url);
    const filled = await recruiteeAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await recruiteeAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page.locator("input[name='candidate.phone']").inputValue(),
    ).toBe("+1 555 0100");
    expect(
      await page
        .locator("input[name='candidate.openQuestionAnswers.7553047.flag']")
        .first()
        .isChecked(),
    ).toBe(true);
    expect(
      await page
        .locator("input[name='candidate.agreements.0.consent']")
        .isChecked(),
    ).toBe(true);
    expect(
      recruiteeBoard.state.requests.some(
        (request) => request.method === "POST",
      ),
    ).toBe(false);
  });

  test("fills and verifies CareerPlug's live #new_app form", async () => {
    const plan: AdapterPlan = {
      fields: [
        field(
          "app[applicant_attributes][firstname]",
          "First Name",
          "text",
          "Jane",
          { required: true },
        ),
        field(
          "app[applicant_attributes][lastname]",
          "Last Name",
          "text",
          "Doe",
          { required: true },
        ),
        field(
          "app[applicant_attributes][email]",
          "Email",
          "email",
          "jane.doe@example.test",
          { required: true },
        ),
        field(
          "app[applicant_attributes][phone]",
          "Phone",
          "phone",
          "+1 555 0100",
          { required: true },
        ),
        field(
          "app[applicant_attributes][address]",
          "Address",
          "text",
          "12 Sample Street",
        ),
        field("app[applicant_attributes][city]", "City", "text", "Ottawa"),
        field(
          "app[answer_sets_attributes][0][answer_id]",
          "Are you legally authorized to work in the sample country?",
          "select",
          "Yes",
          {
            options: ["Yes", "I will require sponsorship", "No"],
            required: true,
          },
        ),
        field(
          "app[answer_sets_attributes][1][answer_text]",
          "Please describe your sample experience.",
          "textarea",
          "Sample answer.",
          { required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        filename: "jane-doe-resume.pdf",
        fieldName: null,
      },
      url: `${careerplugBoard.url}/jobs/sample-live/apps/new`,
    };

    const page = await driver.open(plan.url);
    const filled = await careerplugAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(9);

    const verified = await careerplugAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page
        .locator("select[name='app[answer_sets_attributes][0][answer_id]']")
        .inputValue(),
    ).toBe("11");
  });

  test("does not count a click inside a form whose class says submit as a submit click", async () => {
    const page = await driver.open(
      `${careerplugBoard.url}/jobs/sample-live/apps/new`,
    );

    await page.addInitScript(SUBMIT_GUARD_SCRIPT);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .locator("input[name='app[applicant_attributes][email]']")
      .click();

    const guard = await page.evaluate(() => {
      const state = globalThis.overtureS1Guard;

      return {
        submitClicks: state?.submitClicks ?? 0,
        submitEvents: state?.submitEvents ?? 0,
      };
    });

    expect(guard).toEqual({ submitClicks: 0, submitEvents: 0 });
  });
});
