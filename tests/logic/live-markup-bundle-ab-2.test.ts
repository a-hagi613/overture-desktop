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
import { bamboohrAdapter } from "@overture/engine/ats/bamboohr/adapter";
import { parseBamboohrDetail } from "@overture/engine/ats/bamboohr/reader";
import { jazzhrAdapter } from "@overture/engine/ats/jazzhr/adapter";
import { readJazzhrFormHtml } from "@overture/engine/ats/jazzhr/reader";
import { teamtailorAdapter } from "@overture/engine/ats/teamtailor/adapter";
import { readTeamtailorFormHtml } from "@overture/engine/ats/teamtailor/reader";

import type { AtsFixtureBoard } from "./ats-fixture-server.ts";
import { startAtsFixtureBoard } from "./ats-fixture-server.ts";

/**
 * The live-markup regressions from issue #155 for the second bundle: Teamtailor's consent and resume slots,
 * BambooHR's unnamed uploads and yes/no custom questions, and JazzHR's checkbox-pair questionnaire. Each fixture
 * mirrors the live control names with invented people; the browser half proves the filler and verifier meet them.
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

describe("§8 Teamtailor reads the live form's consent and resume", () => {
  test("describes the Dropzone resume slot as a file and the privacy checkbox as a consent", async () => {
    const read = await readTeamtailorFormHtml(
      fixtureFile("teamtailor", "live.html"),
    );

    expect(
      read?.questions.find(
        (question) => question.fieldName === "candidate[resume_remote_url]",
      ),
    ).toMatchObject({
      fieldType: "file",
      label: "Resume",
      required: true,
    });
    expect(
      read?.questions.find(
        (question) => question.fieldName === "candidate[consent_given]",
      ),
    ).toMatchObject({
      fieldType: "checkbox",
      label: "I agree to the privacy policy and terms",
      required: true,
    });
    expect(
      read?.questions.some(
        (question) => question.fieldName === "candidate_resume_remote_url",
      ),
    ).toBe(false);
  });
});

describe("§8 BambooHR reads the live custom questions", () => {
  test("maps yes/no custom questions to a radio and keeps the live names", () => {
    const read = parseBamboohrDetail(
      fixtureFile("bamboohr", "live-detail.json"),
    );

    expect(
      read?.questions.find(
        (question) => question.fieldName === "customQuestionAnswers.yes_no_37",
      ),
    ).toMatchObject({
      fieldType: "radio",
      label: "Are you 18 years or older?",
      options: ["Yes", "No"],
      required: true,
    });
    expect(
      read?.questions.find(
        (question) => question.fieldName === "customQuestionAnswers.short_35",
      ),
    ).toMatchObject({ fieldType: "text", required: true });
  });
});

describe("§8 JazzHR groups a checkbox pair into the question it asks", () => {
  test("reads one radio per yes/no pair with its printed label and required flag", async () => {
    const read = await readJazzhrFormHtml(fixtureFile("jazzhr", "live.html"));

    expect(
      read.questions.find(
        (question) => question.fieldName === "resumator-questionnaire[1433406]",
      ),
    ).toMatchObject({
      fieldType: "radio",
      label:
        "Are you at least 18 years old and possess a valid driver's license?",
      options: ["Yes", "No"],
      required: true,
    });
    expect(
      read.questions.some((question) =>
        question.fieldName.startsWith("resumator-checkbox-"),
      ),
    ).toBe(false);
  });
});

describeBrowser("§10.2 live markup fill and verify", () => {
  let teamtailorBoard: AtsFixtureBoard;
  let bamboohrBoard: AtsFixtureBoard;
  let jazzhrBoard: AtsFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    teamtailorBoard = await startAtsFixtureBoard("teamtailor", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/jobs/teamtailor-live/applications/new",
      },
    ]);
    bamboohrBoard = await startAtsFixtureBoard("bamboohr", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/careers/105",
      },
      {
        contentType: "application/json; charset=utf-8",
        file: "live-detail.json",
        path: "/careers/105/detail",
      },
    ]);
    jazzhrBoard = await startAtsFixtureBoard("jazzhr", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/apply/SampleLiveToken/Sample-Live-Analyst",
      },
    ]);

    profileDir = mkdtempSync(join(tmpdir(), "overture-live-markup-2-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await teamtailorBoard.close();
    await bamboohrBoard.close();
    await jazzhrBoard.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("fills and verifies Teamtailor's live form", async () => {
    const plan: AdapterPlan = {
      fields: [
        field("candidate[first_name]", "First name", "text", "Jane", {
          required: true,
        }),
        field("candidate[last_name]", "Last name", "text", "Doe", {
          required: true,
        }),
        field("candidate[email]", "Email", "email", "jane.doe@example.test", {
          required: true,
        }),
        field("candidate[phone]", "Phone", "phone", "+1 555 0100"),
        field(
          "candidate[answers_attributes][0][boolean]",
          "Are you open for sample communication?",
          "radio",
          "No",
          { options: ["Yes", "No"] },
        ),
        field(
          "candidate[answers_attributes][1][text]",
          "What is your sample home address?",
          "text",
          "12 Sample Street",
        ),
        field(
          "candidate[consent_given]",
          "I agree to the privacy policy and terms",
          "checkbox",
          "Yes",
          { required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        fieldName: null,
        filename: "jane-doe-resume.pdf",
      },
      url: `${teamtailorBoard.url}/jobs/teamtailor-live/applications/new`,
    };

    const page = await driver.open(plan.url);
    const filled = await teamtailorAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await teamtailorAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page.locator("input[name='candidate[consent_given]']").isChecked(),
    ).toBe(true);
    expect(
      await page.locator("input[name='candidate[resume_remote_url]']").count(),
    ).toBe(1);
  });

  test("fills and verifies BambooHR's unnamed uploads and yes/no question", async () => {
    const plan: AdapterPlan = {
      fields: [
        field("firstName", "First Name", "text", "Jane", { required: true }),
        field("lastName", "Last Name", "text", "Doe", { required: true }),
        field("email", "Email", "email", "jane.doe@example.test", {
          required: true,
        }),
        field("phone", "Phone", "phone", "+1 555 0100", { required: true }),
        field("streetAddress.value", "Address", "text", "12 Sample Street", {
          required: true,
        }),
        field("city.value", "City", "text", "Sampleville", { required: true }),
        field("state.value", "State", "select", "ON", {
          options: ["ON", "QC"],
          required: true,
        }),
        field("zip.value", "ZIP", "text", "K1A 0B1", { required: true }),
        field("countryId.value", "Country", "select", "Canada", {
          options: ["Canada", "United States"],
          required: true,
        }),
        field("dateAvailable", "Date Available", "date", "2027-01-15"),
        field(
          "educationLevelId",
          "Highest Education Obtained",
          "select",
          "Bachelor's Degree",
          {
            options: ["High School", "Bachelor's Degree"],
            required: true,
          },
        ),
        field(
          "customQuestionAnswers.short_35",
          "What is your sample professional designation?",
          "text",
          "Sample designation",
          { required: true },
        ),
        field(
          "customQuestionAnswers.yes_no_37",
          "Are you 18 years or older?",
          "radio",
          "Yes",
          { options: ["Yes", "No"], required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        fieldName: null,
        filename: "jane-doe-resume.pdf",
      },
      url: `${bamboohrBoard.url}/careers/105`,
    };

    const page = await driver.open(plan.url);
    const filled = await bamboohrAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(14);

    const verified = await bamboohrAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(await page.locator("input[name='firstName']").inputValue()).toBe(
      "Jane",
    );
    expect(
      await page
        .locator("input[name='customQuestionAnswers.yes_no_37']")
        .first()
        .isChecked(),
    ).toBe(true);
  });

  test("fills and verifies JazzHR's checkbox-pair questionnaire", async () => {
    const plan: AdapterPlan = {
      fields: [
        field("resumator-firstname-value", "First Name", "text", "Jane", {
          required: true,
        }),
        field("resumator-lastname-value", "Last Name", "text", "Doe", {
          required: true,
        }),
        field(
          "resumator-email-value",
          "Email Address",
          "email",
          "jane.doe@example.test",
          { required: true },
        ),
        field("resumator-phone-value", "Phone", "phone", "+1 555 0100", {
          required: true,
        }),
        field(
          "resumator-questionnaire[1433406]",
          "Are you at least 18 years old and possess a valid driver's license?",
          "radio",
          "Yes",
          { options: ["Yes", "No"], required: true },
        ),
        field(
          "resumator-questionnaire[1433420]",
          "Will you now or in the future require employer sponsorship?",
          "radio",
          "No",
          { options: ["Yes", "No"], required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        fieldName: null,
        filename: "jane-doe-resume.pdf",
      },
      url: `${jazzhrBoard.url}/apply/SampleLiveToken/Sample-Live-Analyst`,
    };

    const page = await driver.open(plan.url);
    const filled = await jazzhrAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(7);

    const verified = await jazzhrAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page
        .locator("input[name='resumator-questionnaire[1433406]']")
        .inputValue(),
    ).toBe("Yes");
    expect(
      await page
        .locator("input[name='resumator-checkbox-1433420-2']")
        .isChecked(),
    ).toBe(true);
  });
});
