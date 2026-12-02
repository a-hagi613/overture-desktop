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

import type { Ats } from "@overture/shared/ats";
import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import type { AdapterField, AdapterPlan } from "@overture/engine/ats";
import { adapterFor } from "@overture/engine/ats";
import { readAshbyQuestions } from "@overture/engine/ats/ashby/reader";
import { readLeverQuestions } from "@overture/engine/ats/lever/reader";
import { readPersonioQuestions } from "@overture/engine/ats/personio/reader";
import { readRecruiteeQuestions } from "@overture/engine/ats/recruitee/reader";
import { readSmartRecruitersQuestions } from "@overture/engine/ats/smartrecruiters/reader";
import { readTeamtailorQuestions } from "@overture/engine/ats/teamtailor/reader";
import { readWorkableQuestions } from "@overture/engine/ats/workable/reader";

import type { AtsFixtureBoard } from "./ats-fixture-server.ts";
import { startAtsFixtureBoard } from "./ats-fixture-server.ts";

/**
 * The bundle-A fixture suite (`docs/SPEC.md` §10.2–§10.5, §20): read → fill → verify against local PII-free forms
 * with the real Camoufox driver, for Lever, Ashby, Workable, SmartRecruiters, Teamtailor, Recruitee and Personio.
 * No test clicks Submit; each fixture board proves it saw no submission.
 */
setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const EMAIL = "jane.doe@example.test";

const resume = (fieldName: string): AdapterField => ({
  answer: null,
  fieldName,
  fieldType: "file",
  label: "Resume",
  options: [],
  required: true,
});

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

export interface FamilyCase {
  ats: Ats;
  /** The fixture path that serves the application form. */
  formPath: string;
  /** The fixture path with a visible captcha. */
  captchaPath: string;
  /** The fixture path of the posting page, for a board whose form lives on another path. */
  postingPath?: string | undefined;
  /** The fixture path that serves the board's confirmation. */
  confirmationPath: string;
  /** The posting URL passed to `confirmation`, for a board whose confirmation is a path. */
  jobPath: string;
  resumeName: string;
  fields: readonly AdapterField[];
  /** The browser fallback reader. */
  readQuestions: (page: Parameters<typeof readLeverQuestions>[0]) => Promise<
    {
      fieldName: string;
    }[]
  >;
  emailSelector: string;
  resumeSelector: string;
}

export const FAMILIES: readonly FamilyCase[] = [
  {
    ats: "lever",
    captchaPath: "/sampleco/lever-1004/apply",
    confirmationPath: "/sampleco/lever-1001/thanks",
    emailSelector: "#email",
    fields: [
      field("name", "Full name", "text", "Jane Doe", { required: true }),
      field("email", "Email", "email", EMAIL, { required: true }),
      field("phone", "Phone", "phone", "5550100100"),
      field("location", "Current location", "text", "Toronto, Ontario, Canada"),
      field(
        "comments",
        "Cover Letter",
        "textarea",
        "I would like to join the sample team.",
      ),
      field(
        "work_auth",
        "Are you legally authorized to work in Canada?",
        "radio",
        "Yes",
        {
          options: ["Yes", "No"],
          required: true,
        },
      ),
      field(
        "skills[]",
        "Which tools do you use?",
        "multiselect",
        "TypeScript, SQL",
        {
          options: ["TypeScript", "SQL", "Figma"],
        },
      ),
      field("hear_about", "How did you hear about us?", "select", "Job board", {
        options: ["Job board", "LinkedIn", "Referral"],
      }),
      resume("resume"),
    ],
    formPath: "/sampleco/lever-1001/apply",
    jobPath: "/sampleco/lever-1001",
    readQuestions: readLeverQuestions,
    resumeName: "resume",
    resumeSelector: "#resume",
  },
  {
    ats: "ashby",
    captchaPath: "/ashby-2004",
    confirmationPath: "/ashby-2001/submitted",
    emailSelector: "#_systemfield_email",
    fields: [
      field("_systemfield_name", "Full Name", "text", "Jane Doe", {
        required: true,
      }),
      field("_systemfield_email", "Email", "email", EMAIL, { required: true }),
      field("_systemfield_phone", "Phone", "phone", "5550100100"),
      field("question_18", "Are you 18 or older?", "radio", "Yes", {
        options: ["Yes", "No"],
        required: true,
      }),
      field(
        "question_auth",
        "Are you legally authorized to work in Canada?",
        "radio",
        "Yes",
        { options: ["Yes", "No"], required: true },
      ),
      field(
        "question_tools",
        "Which tools do you use?",
        "multiselect",
        "TypeScript, SQL",
        {
          options: ["TypeScript", "SQL", "Figma"],
        },
      ),
      field(
        "question_hear",
        "How did you hear about us?",
        "select",
        "Job board",
        {
          options: ["Job board", "LinkedIn", "Referral"],
        },
      ),
      field(
        "question_note",
        "Anything else?",
        "textarea",
        "Thank you for your time.",
      ),
      resume("_systemfield_resume"),
    ],
    formPath: "/ashby-2001",
    jobPath: "/ashby-2001",
    readQuestions: readAshbyQuestions,
    resumeName: "_systemfield_resume",
    resumeSelector: "#_systemfield_resume",
  },
  {
    ats: "workable",
    captchaPath: "/workable-3004",
    confirmationPath: "/workable-3001/submitted",
    emailSelector: "#email",
    fields: [
      field("first_name", "First name", "text", "Jane", { required: true }),
      field("last_name", "Last name", "text", "Doe", { required: true }),
      field("email", "Email", "email", EMAIL, { required: true }),
      field("phone", "Phone", "phone", "5550100100"),
      field(
        "cover_letter",
        "Cover letter",
        "textarea",
        "I would like to join the sample team.",
      ),
      field("hear_about", "How did you hear about us?", "select", "Job board", {
        options: ["Job board", "LinkedIn", "Referral"],
      }),
      field(
        "work_auth",
        "Are you authorized to work in Canada?",
        "radio",
        "Yes",
        {
          options: ["Yes", "No"],
          required: true,
        },
      ),
      field(
        "tools",
        "Which tools do you use?",
        "multiselect",
        "TypeScript, SQL",
        {
          options: ["TypeScript", "SQL", "Figma"],
        },
      ),
      resume("resume"),
    ],
    formPath: "/workable-3001",
    jobPath: "/workable-3001",
    readQuestions: readWorkableQuestions,
    resumeName: "resume",
    resumeSelector: "#resume",
  },
  {
    ats: "smartrecruiters",
    captchaPath: "/smart-4004",
    confirmationPath: "/smart-4001/submitted",
    emailSelector: "#email",
    fields: [
      field("firstName", "First name", "text", "Jane", { required: true }),
      field("lastName", "Last name", "text", "Doe", { required: true }),
      field("email", "Email", "email", EMAIL, { required: true }),
      field("phone", "Phone", "phone", "5550100100"),
      field(
        "coverLetter",
        "Cover letter",
        "textarea",
        "I would like to join the sample team.",
      ),
      field("hearAbout", "How did you hear about us?", "select", "Job board", {
        options: ["Job board", "LinkedIn", "Referral"],
      }),
      field(
        "workAuth",
        "Are you authorized to work in Canada?",
        "radio",
        "Yes",
        {
          options: ["Yes", "No"],
          required: true,
        },
      ),
      field(
        "tools",
        "Which tools do you use?",
        "multiselect",
        "TypeScript, SQL",
        {
          options: ["TypeScript", "SQL", "Figma"],
        },
      ),
      resume("resume"),
    ],
    formPath: "/smart-4001",
    jobPath: "/smart-4001",
    readQuestions: readSmartRecruitersQuestions,
    resumeName: "resume",
    resumeSelector: "#resume",
  },
  {
    ats: "teamtailor",
    captchaPath: "/jobs/teamtailor-5004/applications/new",
    confirmationPath: "/jobs/teamtailor-5001/applications",
    emailSelector: "#candidate_email",
    fields: [
      field("candidate[first_name]", "First name", "text", "Jane", {
        required: true,
      }),
      field("candidate[last_name]", "Last name", "text", "Doe", {
        required: true,
      }),
      field("candidate[email]", "Email", "email", EMAIL, { required: true }),
      field("candidate[phone]", "Phone", "phone", "5550100100"),
      field(
        "candidate[location]",
        "Location",
        "text",
        "Toronto, Ontario, Canada",
      ),
      field(
        "candidate[cover_letter]",
        "Cover letter",
        "textarea",
        "I would like to join the sample team.",
      ),
      field(
        "candidate[linkedin]",
        "LinkedIn",
        "url",
        "https://example.test/jane-doe",
      ),
      resume("candidate[resume]"),
    ],
    formPath: "/jobs/teamtailor-5001/applications/new",
    jobPath: "/jobs/teamtailor-5001",
    readQuestions: readTeamtailorQuestions,
    resumeName: "candidate[resume]",
    resumeSelector: "#candidate_resume",
  },
  {
    ats: "recruitee",
    captchaPath: "/o/recruitee-6004/c/new",
    confirmationPath: "/o/recruitee-6001/c",
    emailSelector: "#candidate_email",
    fields: [
      field("candidate[name]", "Full name", "text", "Jane Doe", {
        required: true,
      }),
      field("candidate[email]", "Email", "email", EMAIL, { required: true }),
      field("candidate[phone]", "Phone", "phone", "5550100100"),
      field(
        "candidate[location]",
        "Location",
        "text",
        "Toronto, Ontario, Canada",
      ),
      field(
        "candidate[cover_letter]",
        "Cover letter",
        "textarea",
        "I would like to join the sample team.",
      ),
      field(
        "candidate[linkedin]",
        "LinkedIn",
        "url",
        "https://example.test/jane-doe",
      ),
      resume("candidate[cv]"),
    ],
    formPath: "/o/recruitee-6001/c/new",
    jobPath: "/o/recruitee-6001",
    postingPath: "/o/recruitee-6001",
    readQuestions: readRecruiteeQuestions,
    resumeName: "candidate[cv]",
    resumeSelector: "#candidate_cv",
  },
  {
    ats: "personio",
    captchaPath: "/job/personio-7004/apply",
    confirmationPath: "/job/personio-7001/confirmation",
    emailSelector: "#email",
    fields: [
      field("first_name", "First name", "text", "Jane", { required: true }),
      field("last_name", "Last name", "text", "Doe", { required: true }),
      field("email", "Email", "email", EMAIL, { required: true }),
      field("phone", "Phone", "phone", "5550100100"),
      field("available_from", "Earliest start date", "date", "2026-01-05"),
      field(
        "custom_attribute_1",
        "How did you hear about us?",
        "select",
        "Job board",
        {
          options: ["Job board", "LinkedIn", "Referral"],
        },
      ),
      field(
        "custom_attribute_2",
        "Are you authorized to work in Canada?",
        "radio",
        "Yes",
        {
          options: ["Yes", "No"],
          required: true,
        },
      ),
      field(
        "custom_attribute_3",
        "Which tools do you use?",
        "multiselect",
        "TypeScript, SQL",
        {
          options: ["TypeScript", "SQL", "Figma"],
        },
      ),
      field(
        "custom_attribute_4",
        "Anything else?",
        "textarea",
        "Thank you for your time.",
      ),
      resume("documents.cv"),
    ],
    formPath: "/job/personio-7001/apply",
    jobPath: "/job/personio-7001",
    readQuestions: readPersonioQuestions,
    resumeName: "documents.cv",
    resumeSelector: 'input[name="documents.cv"]',
  },
];

function planFor(
  board: AtsFixtureBoard,
  family: FamilyCase,
  path: string,
  fields: readonly AdapterField[],
): AdapterPlan {
  return {
    fields,
    resume: {
      bytes: RESUME_BYTES,
      fieldName: family.resumeName,
      filename: "jane-doe-resume.pdf",
    },
    url: `${board.url}${path}`,
  };
}

/**
 * One bundle-A family by its ATS id.
 * @param ats The family's ATS.
 * @returns Its fixture case.
 */
export function bundleAFamily(ats: Ats): FamilyCase {
  const found = FAMILIES.find((family) => family.ats === ats);

  if (found === undefined) {
    throw new Error(`the ${ats} bundle-A fixture family is missing`);
  }

  return found;
}

/**
 * Registers the shared bundle-A suite for the families a test file owns (one process per family keeps a browser
 * crash inside the shard that owns it).
 * @param families The families this test file runs.
 */
export function describeBundleAFamilies(families: readonly FamilyCase[]) {
  describeBrowser("§10.2 bundle-A fixture suites", () => {
    const boards = new Map<Ats, AtsFixtureBoard>();
    let driver: CamoufoxDriver;
    let profileDir: string;

    beforeAll(async () => {
      profileDir = mkdtempSync(join(tmpdir(), "overture-bundle-a-"));

      driver = new CamoufoxDriver({
        headless: "virtual",
        os: "linux",
        profileDir,
        windowSize: [1280, 900],
      });

      const started = await Promise.all(
        families.map(async (family) => ({
          ats: family.ats,
          board: await startAtsFixtureBoard(family.ats, [
            { file: "standard.html", path: family.formPath },
            { file: "captcha.html", path: family.captchaPath },
            { file: "confirmation.html", path: family.confirmationPath },
            ...(family.postingPath === undefined
              ? []
              : [{ file: "posting.html", path: family.postingPath }]),
          ]),
        })),
      );

      for (const entry of started) {
        boards.set(entry.ats, entry.board);
      }
    });

    afterAll(async () => {
      await driver.close();

      await Promise.all(
        [...boards.values()].map(async (board) => await board.close()),
      );

      rmSync(profileDir, { force: true, recursive: true });
    });

    function boardOf(ats: Ats): AtsFixtureBoard {
      const found = boards.get(ats);

      if (found === undefined) {
        throw new Error(`the ${ats} fixture board did not start`);
      }

      return found;
    }

    function registerFamily(family: FamilyCase) {
      describe(family.ats, () => {
        test("fills every approved answer and verifies cleanly", async () => {
          const plan = planFor(
            boardOf(family.ats),
            family,
            family.formPath,
            family.fields,
          );

          const adapter = adapterFor(family.ats);

          if (adapter === null) {
            throw new Error(`${family.ats} has no adapter`);
          }

          const page = await driver.open(plan.url);
          const filled = await adapter.fill(page, plan);

          expect(filled.formFound).toBe(true);
          expect(filled.failures).toEqual([]);
          expect(filled.filled).toBe(family.fields.length);

          const verified = await adapter.verify(page, plan);

          expect(verified.problems).toEqual([]);
          expect(verified.outcome).toBe("ok");
          expect(verified.captcha).toEqual({ present: false, provider: null });

          expect(await page.locator(family.emailSelector).inputValue()).toBe(
            EMAIL,
          );
          expect(
            await page
              .locator(family.resumeSelector)
              .evaluate((input) =>
                input instanceof HTMLInputElement
                  ? (input.files?.length ?? 0)
                  : 0,
              ),
          ).toBe(1);

          // §2.8: the adapter fills, it never submits. The fixture board sees no POST at all.
          expect(
            boardOf(family.ats).state.requests.every(
              (request) => request.method === "GET",
            ),
          ).toBe(true);
        });

        test("catches an answer the live form no longer matches (§10.4)", async () => {
          const plan = planFor(
            boardOf(family.ats),
            family,
            family.formPath,
            family.fields,
          );

          const adapter = adapterFor(family.ats);

          if (adapter === null) {
            throw new Error(`${family.ats} has no adapter`);
          }

          const page = await driver.open(plan.url);

          await adapter.fill(page, plan);

          const changed = plan.fields.map((planned) =>
            planned.fieldName === family.fields[1]?.fieldName
              ? { ...planned, answer: "grace.hopper@example.test" }
              : planned,
          );

          const verified = await adapter.verify(page, {
            ...plan,
            fields: changed,
          });

          expect(verified.outcome).toBe("form_changed");
          expect(
            verified.problems.some(
              (problem) =>
                problem.kind === "value_mismatch" &&
                problem.fieldName === family.fields[1]?.fieldName,
            ),
          ).toBe(true);

          expect(verified.captcha.present).toBe(false);
        });

        test("detects a captcha without solving it (§10.5)", async () => {
          const plan = planFor(
            boardOf(family.ats),
            family,
            family.captchaPath,
            family.fields.slice(0, 2),
          );

          const adapter = adapterFor(family.ats);

          if (adapter === null) {
            throw new Error(`${family.ats} has no adapter`);
          }

          const page = await driver.open(plan.url);

          await adapter.fill(page, plan);

          const verified = await adapter.verify(page, plan);

          expect(verified.captcha).toEqual({
            present: true,
            provider: "hcaptcha",
          });
        });

        test("recognises the confirmation signal (§10.2)", async () => {
          const adapter = adapterFor(family.ats);

          if (adapter === null) {
            throw new Error(`${family.ats} has no adapter`);
          }

          const page = await driver.open(
            `${boardOf(family.ats).url}${family.confirmationPath}`,
          );

          expect(
            await adapter.confirmation(
              page,
              `${boardOf(family.ats).url}${family.jobPath}`,
            ),
          ).toBe(true);
        });

        test("reports a page with no form instead of filling nothing", async () => {
          const plan = planFor(
            boardOf(family.ats),
            family,
            "/no-form",
            family.fields,
          );

          const adapter = adapterFor(family.ats);

          if (adapter === null) {
            throw new Error(`${family.ats} has no adapter`);
          }

          const page = await driver.open(`${boardOf(family.ats).url}/no-form`);

          expect(await adapter.fill(page, plan)).toEqual({
            failures: [],
            filled: 0,
            formFound: false,
            skipped: 0,
          });
          expect((await adapter.verify(page, plan)).outcome).toBe(
            "form_changed",
          );
        });

        if (family.postingPath !== undefined) {
          test("follows the posting to the board's apply URL", async () => {
            const plan = planFor(
              boardOf(family.ats),
              family,
              family.postingPath ?? "",
              family.fields,
            );

            const page = await driver.open(plan.url);
            const adapter = adapterFor(family.ats);

            if (adapter === null) {
              throw new Error(`${family.ats} has no adapter`);
            }

            const filled = await adapter.fill(page, plan);

            expect(filled.formFound).toBe(true);
            expect(page.url()).toBe(
              `${boardOf(family.ats).url}${family.formPath}`,
            );
            expect((await adapter.verify(page, plan)).outcome).toBe("ok");
          });
        }

        test("reads the rendered form when HTTP could not see it", async () => {
          const page = await driver.open(
            `${boardOf(family.ats).url}${family.formPath}`,
          );

          const questions = await family.readQuestions(page);

          const firstField = family.fields[0]?.fieldName ?? "";

          expect(firstField).not.toBe("");
          expect(questions.length).toBeGreaterThan(3);
          expect(questions.map((question) => question.fieldName)).toContain(
            firstField,
          );
        });
      });
    }

    for (const family of families) {
      registerFamily(family);
    }
  });
}
