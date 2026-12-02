/**
 * The two live forms that filled wrong answers in #154 (`docs/SPEC.md` §2, §8 step 4, §10.4).
 *
 * Each case drives the recorded live shape (fixtures/paylocity/live-apply.html, fixtures/hiringthing/live-job.html)
 * end to end the way the rehearsal does: the browser read prep uses, the real answer plan with the fake profile and
 * `mapper: null`, the family's fill, and its pre-submit diff. A wrong answer here is an accuracy bug: the plan must
 * leave a question blank when it has no true fact, and the widget must read back what the plan approved.
 */

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import type { Page } from "playwright-core";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import type {
  AdapterPlan,
  AdapterProblem,
  AtsAdapter,
} from "@overture/engine/ats";
import { hiringthingAdapter } from "@overture/engine/ats/hiringthing/adapter";
import { openHiringthingForm } from "@overture/engine/ats/hiringthing/reader";
import { paylocityAdapter } from "@overture/engine/ats/paylocity/adapter";
import { readPortalFormQuestions } from "@overture/engine/ats/portal/dom-form";
import { portalQuestionsRead } from "@overture/engine/ats/portal/reader";
import {
  answerPlan,
  createFactSource,
} from "@overture/engine/prep/answer-plan";
import type { FormField } from "@overture/engine/prep/form";
import { memoryQuestionBank } from "@overture/engine/prep/question-bank";
import type { AnswerPlan } from "@overture/engine/prep/answer-plan";
import {
  adapterPlanFor,
  tallyFields,
} from "@overture/engine/proofs/s1-fill-only";

import type { PortalFixtureBoard } from "./portal-fixture-server.ts";
import { startPortalFixtureBoard } from "./portal-fixture-server.ts";

setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

/** The fake profile the devbox rehearsal uses (`docs/proofs/s1-profile.example.json`): no real person. */
const FACTS = {
  birth_year: "1990",
  current_city: "Ottawa",
  current_country: "Canada",
  current_employer: "Northwind Logistics",
  current_job_title: "Senior Backend Engineer",
  degree_highest: "B.Sc. Computer Science",
  email: "jordan.avery@example.test",
  how_did_you_hear: "Job board",
  legal_name: "Jordan Avery",
  linkedin_url: "example.test/in/jordan-avery",
  notice_period: "6 weeks",
  phone: "+1 555 0100",
  preferred_name: "Jordan",
} as const;

const SCOPED_FACTS = new Map([
  ["work_auth:CA", "Yes"],
  ["work_auth:US", "Yes"],
  ["sponsorship_required:CA", "No"],
  ["sponsorship_required:US", "No"],
]);

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const RESUME_FILENAME = "jordan-avery-resume.pdf";

async function plannedFor(
  adapter: AtsAdapter,
  fields: readonly FormField[],
  url: string,
): Promise<{ adapterPlan: AdapterPlan; plan: AnswerPlan }> {
  const plan = await answerPlan({
    bank: memoryQuestionBank(),
    currentYear: 2026,
    facts: createFactSource({ scoped: SCOPED_FACTS, values: FACTS }),
    fields,
    guesses: {
      age_18_plus: true,
      how_did_you_hear: true,
      preferred_name: true,
    },
    job: { countryCode: null, currency: null },
    mapper: null,
  });

  return {
    adapterPlan: adapterPlanFor({
      plan,
      resume: { bytes: RESUME_BYTES, filename: RESUME_FILENAME },
      url,
    }),
    plan,
  };
}

function answerOf(plan: AnswerPlan, fieldName: string) {
  return plan.fields.find((field) => field.field.fieldName === fieldName);
}

function problemsFor(problems: readonly AdapterProblem[], kind: string) {
  return problems.filter((problem) => problem.kind === kind);
}

/**
 * The fields whose approved answer the fill could not write. A blank required question legitimately lands in the
 * fill's failure list: that is how it reaches the person as an unknown required question.
 * @param plan The approved plan.
 * @param failures The fill's failure list.
 * @returns The planned fields that owed an answer and did not get it.
 */
function failedAnswers(
  plan: AdapterPlan,
  failures: readonly { fieldName: string | null }[],
) {
  const failed = new Set(failures.map((failure) => failure.fieldName));

  return plan.fields.filter(
    (field) =>
      failed.has(field.fieldName) &&
      field.answer !== null &&
      field.answer.trim() !== "",
  );
}

/**
 * Reads one live control's checked state and value.
 * @param page The page the fill ran on.
 * @param selector The control's attribute selector.
 * @returns The checked state and value the DOM holds.
 */
async function liveValue(page: Page, selector: string) {
  return await page
    .locator(selector)
    .first()
    .evaluate((element) =>
      element instanceof HTMLInputElement
        ? { checked: element.checked, value: element.value }
        : { checked: null, value: element.textContent.trim() },
    );
}

describeBrowser(
  "§10.4 the live forms that filled wrong answers in #154",
  () => {
    let paylocityBoard: PortalFixtureBoard;
    let hiringthingBoard: PortalFixtureBoard;
    let driver: CamoufoxDriver;
    let profileDir: string;

    beforeAll(async () => {
      paylocityBoard = await startPortalFixtureBoard([
        {
          applyPath: "/paylocity/jobs/PAY-1001/apply",
          fixture: "paylocity/live-apply.html",
          jobPath: "/paylocity/jobs/PAY-1001/apply",
        },
      ]);

      hiringthingBoard = await startPortalFixtureBoard([
        {
          applyPath: "/hiringthing/jobs/HT-1001",
          fixture: "hiringthing/live-job.html",
          jobPath: "/hiringthing/jobs/HT-1001",
        },
      ]);

      profileDir = mkdtempSync(join(tmpdir(), "overture-wrong-fills-"));

      driver = new CamoufoxDriver({
        headless: "virtual",
        os: "linux",
        profileDir,
        windowSize: [1280, 900],
      });
    });

    afterAll(async () => {
      await driver.close();
      await Promise.all([paylocityBoard.close(), hiringthingBoard.close()]);
      rmSync(profileDir, { force: true, recursive: true });
    });

    test("Paylocity keeps the contact country, and reads it back, without inventing the rest", async () => {
      const url = `${paylocityBoard.url}/paylocity/jobs/PAY-1001/apply`;
      const page = await driver.open(url);
      const questions = await readPortalFormQuestions(page, "#appDetailDiv");
      const read = portalQuestionsRead(questions, "browser");

      expect(read.kind).toBe("questions");

      if (read.kind !== "questions") {
        return;
      }

      const { adapterPlan, plan } = await plannedFor(
        paylocityAdapter,
        read.plan.fields,
        url,
      );

      // The live country widget is a select the plan can match, not free text that swallows the question.
      expect(answerOf(plan, "public-site-address-country")).toMatchObject({
        field: { fieldType: "select", label: "Country" },
        value: "Canada",
      });

      // The person's own contact city and country stay; the employer's and school's address do not borrow them.
      expect(answerOf(plan, "public-site-address-city")?.value).toBe("Ottawa");
      expect(
        answerOf(plan, "public-candidate-work-history-address-0-country")
          ?.value,
      ).toBeNull();
      expect(
        answerOf(plan, "public-candidate-work-history-address-0-city")?.value,
      ).toBeNull();
      expect(answerOf(plan, "educationHistory.city.0")?.value).toBeNull();

      // The company's phone is not the person's phone; the current employer's name is.
      expect(answerOf(plan, "workHistory.companyPhone.0")?.value).toBeNull();
      expect(answerOf(plan, "workHistory.companyName.0")?.value).toBe(
        "Northwind Logistics",
      );

      // The checkbox is a checkbox even though the board gave it an id and no name.
      expect(
        answerOf(plan, "workHistory.currentlyWorkingHere.0"),
      ).toMatchObject({
        field: { fieldType: "checkbox" },
        value: null,
      });

      const filled = await paylocityAdapter.fill(page, adapterPlan);
      const verified = await paylocityAdapter.verify(page, adapterPlan);

      expect(failedAnswers(adapterPlan, filled.failures)).toEqual([]);
      expect(tallyFields(adapterPlan, verified.problems).wrong).toBe(0);

      const unknownRequired = problemsFor(
        verified.problems,
        "unexpected_required",
      ).map((problem) => problem.fieldName);

      expect(unknownRequired).toContain("workHistory.position.0");
      expect(unknownRequired).toContain(
        "public-candidate-work-history-address-0-country",
      );
      expect(unknownRequired).toContain(
        "public-candidate-work-history-address-0-city",
      );
      expect(unknownRequired).toContain("educationHistory.name.0");

      // The live widget shows the approved country, and the unanswered employer country is left empty.
      expect(
        await page
          .locator(".input-select-input-single-value")
          .nth(0)
          .textContent(),
      ).toBe("Canada");

      // Choosing Canada re-keys City to Locality; the approved city follows the question, not the label.
      expect(
        await page.locator('[id="public-site-address-locality"]').inputValue(),
      ).toBe("Ottawa");
      expect(
        await page
          .locator('[id="public-candidate-work-history-address-0-city"]')
          .inputValue(),
      ).toBe("");
      expect(
        await page
          .locator(".input-select-input-single-value")
          .nth(1)
          .textContent(),
      ).toBe("");
      expect(
        (await liveValue(page, '[id="workHistory.currentlyWorkingHere.0"]'))
          .checked,
      ).toBe(false);
    });

    test("HiringThing keeps the country, ignores the dial code and never opts into SMS", async () => {
      const url = `${hiringthingBoard.url}/hiringthing/jobs/HT-1001`;
      const page = await driver.open(url);

      await openHiringthingForm(page);

      const questions = await readPortalFormQuestions(
        page,
        "form#job-application-form",
      );

      const read = portalQuestionsRead(questions, "browser");

      expect(read.kind).toBe("questions");

      if (read.kind !== "questions") {
        return;
      }

      const { adapterPlan, plan } = await plannedFor(
        hiringthingAdapter,
        read.plan.fields,
        url,
      );

      // The dial-code half of the phone is not a question of its own.
      expect(answerOf(plan, "user.phoneCountry")).toBeUndefined();

      expect(answerOf(plan, "user.country")).toMatchObject({
        field: { fieldType: "select", label: "Country:" },
        value: "Canada",
      });

      // The board checks its SMS opt-in after the phone is typed; the plan never answered it.
      expect(answerOf(plan, "user.contact_preference")).toMatchObject({
        field: { fieldType: "checkbox" },
        value: null,
      });

      const filled = await hiringthingAdapter.fill(page, adapterPlan);
      const verified = await hiringthingAdapter.verify(page, adapterPlan);

      expect(failedAnswers(adapterPlan, filled.failures)).toEqual([]);
      expect(tallyFields(adapterPlan, verified.problems).wrong).toBe(0);
      expect(problemsFor(verified.problems, "checkbox_mismatch")).toEqual([]);
      expect(problemsFor(verified.problems, "value_mismatch")).toEqual([]);

      expect(
        (
          await page.locator(".Select-value-label").first().textContent()
        )?.trim(),
      ).toBe("Canada");
      expect(
        (await liveValue(page, '[id="user.contact_preference"]')).checked,
      ).toBe(false);
    });
  },
);
