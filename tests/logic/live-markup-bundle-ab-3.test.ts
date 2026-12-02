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
import { ashbyAdapter } from "@overture/engine/ats/ashby/adapter";
import { pinpointAdapter } from "@overture/engine/ats/pinpoint/adapter";
import { readPinpointFormHtml } from "@overture/engine/ats/pinpoint/reader";
import { SUBMIT_GUARD_SCRIPT } from "@overture/engine/proofs/s1-fill-only";

import type { AtsFixtureBoard } from "./ats-fixture-server.ts";
import { startAtsFixtureBoard } from "./ats-fixture-server.ts";

/**
 * The live-markup regressions from issue #155 for the third bundle: Pinpoint's React phone/resume/question
 * components and Ashby's location autocomplete and yes/no pairs. The fixtures mirror the live controls with
 * invented people; nothing clicks Submit.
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

describe("§8 Pinpoint reads its React phone, resume and questions", () => {
  test("merges the component props with the server-rendered form", async () => {
    const read = await readPinpointFormHtml(
      fixtureFile("pinpoint", "live.html"),
    );

    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "application_form[application][first_name]",
      "application_form[application][last_name]",
      "application_form[application][email]",
      "application_form[application][phone]",
      "application_form[application][cv]",
      "application_form[application][answers_attributes][0][boolean_answer]",
      "application_form[application][answers_attributes][1][text_answer]",
      "application[process_information]",
    ]);
    expect(
      read.questions.find(
        (question) =>
          question.fieldName === "application_form[application][cv]",
      ),
    ).toMatchObject({ fieldType: "file", label: "Resume" });
    expect(
      read.questions.find(
        (question) =>
          question.fieldName ===
          "application_form[application][answers_attributes][0][boolean_answer]",
      ),
    ).toMatchObject({ fieldType: "radio", options: ["Yes", "No"] });
  });
});

describeBrowser("§10.2 live markup fill and verify", () => {
  let pinpointBoard: AtsFixtureBoard;
  let ashbyBoard: AtsFixtureBoard;
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(async () => {
    pinpointBoard = await startAtsFixtureBoard("pinpoint", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/en/postings/sample-live/applications/new",
      },
    ]);
    ashbyBoard = await startAtsFixtureBoard("ashby", [
      {
        contentType: "text/html; charset=utf-8",
        file: "live.html",
        path: "/sampleco/sample-live/application",
      },
    ]);

    profileDir = mkdtempSync(join(tmpdir(), "overture-live-markup-3-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
  });

  afterAll(async () => {
    await driver.close();
    await pinpointBoard.close();
    await ashbyBoard.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("fills and verifies Pinpoint's live form", async () => {
    const plan: AdapterPlan = {
      fields: [
        field(
          "application_form[application][first_name]",
          "First name",
          "text",
          "Jane",
          { required: true },
        ),
        field(
          "application_form[application][last_name]",
          "Last name",
          "text",
          "Doe",
          { required: true },
        ),
        field(
          "application_form[application][email]",
          "Email",
          "email",
          "jane.doe@example.test",
          { required: true },
        ),
        field(
          "application_form[application][phone]",
          "Phone",
          "phone",
          "+1 555 0100",
        ),
        field(
          "application_form[application][answers_attributes][0][boolean_answer]",
          "Do you live in the sample country?",
          "radio",
          "Yes",
          { options: ["Yes", "No"], required: true },
        ),
        field(
          "application_form[application][answers_attributes][1][text_answer]",
          "Tell us about your sample experience.",
          "textarea",
          "Sample answer.",
          { required: true },
        ),
        field(
          "application[process_information]",
          "I agree to the privacy policy and terms",
          "checkbox",
          "Yes",
          { required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        filename: "jane-doe-resume.pdf",
        fieldName: "application_form[application][cv]",
      },
      url: `${pinpointBoard.url}/en/postings/sample-live/applications/new`,
    };

    const page = await driver.open(plan.url);
    const filled = await pinpointAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(8);

    const verified = await pinpointAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page
        .locator("input[name='application[process_information]']")
        .isChecked(),
    ).toBe(true);
  });

  test("fills Ashby's location autocomplete and yes/no pair", async () => {
    const plan: AdapterPlan = {
      fields: [
        field("_systemfield_name", "Name", "text", "Jane Doe", {
          required: true,
        }),
        field("_systemfield_email", "Email", "email", "jane.doe@example.test", {
          required: true,
        }),
        field("phone-path", "Phone Number", "phone", "+1 555 0100", {
          required: true,
        }),
        field("location-path", "Current Location", "text", "Ottawa"),
        field(
          "auth-path",
          "Are you legally authorized in the sample country?",
          "radio",
          "No",
          {
            options: ["Yes", "No"],
            required: true,
          },
        ),
        field(
          "notes-path",
          "Is there any additional information you want to share?",
          "textarea",
          "Sample answer.",
          { required: true },
        ),
      ],
      resume: {
        bytes: RESUME_BYTES,
        fieldName: null,
        filename: "jane-doe-resume.pdf",
      },
      url: `${ashbyBoard.url}/sampleco/sample-live/application`,
    };

    const page = await driver.open(plan.url);
    const filled = await ashbyAdapter.fill(page, plan);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(filled.filled).toBe(7);

    const verified = await ashbyAdapter.verify(page, plan);

    expect(verified.problems).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(
      await page
        .locator("[data-field-path='location-path'] input")
        .inputValue(),
    ).toBe("Ottawa, Ontario, Canada");
    expect(
      await page
        .locator("[data-field-path='auth-path'] button")
        .nth(1)
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  test("does not count a type-less button outside a form as a submit click", async () => {
    const page = await driver.open("about:blank");
    await page.setContent(
      '<main><div class="ashby-job-posting-right-pane"><button aria-pressed="false">No</button></div></main>',
    );
    await page.addScriptTag({ content: SUBMIT_GUARD_SCRIPT });
    await page.locator("button").click();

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
