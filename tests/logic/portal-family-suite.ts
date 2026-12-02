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
import type {
  AdapterField,
  AdapterPlan,
  AtsAdapter,
} from "@overture/engine/ats";
import type { FormField } from "@overture/engine/prep/form";

import type {
  PortalFixtureBoard,
  PortalFixturePage,
} from "./portal-fixture-server.ts";
import { startPortalFixtureBoard } from "./portal-fixture-server.ts";

/**
 * The one fixture suite every bundle C and D family runs (`docs/SPEC.md` §10.2–§10.5, §20).
 *
 * Each family supplies its own adapter, its own HTTP read of its own fixture, and the few answers its labels need
 * beyond the shared rules. The suite then drives the real Camoufox driver through read → fill → verify against
 * local PII-free forms. It never lets a real submit leave the fixture board: the board's fake endpoint is the
 * only POST target, and the first two tests assert it saw nothing.
 */

setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const RESUME_FILENAME = "jane-doe-resume.pdf";

/** One family's entry into the suite. */
export interface PortalFamilyCase {
  ats: Ats;
  adapter: AtsAdapter;
  page: PortalFixturePage;
  /** Reads the fixture the way prep reads the live page, returning its answerable fields. */
  readFields: () => Promise<FormField[]> | FormField[];
  /** Answers the board's own labels need beyond the shared rules. */
  answers?: Readonly<Record<string, string>>;
}

const positive = "Yes";

/**
 * The shared answer rules: a fake person, a fake phone, and only answers a person would approve.
 *
 * @param field The field the board asked for.
 * @param overrides The family's own answers, keyed by the exact label.
 * @returns The answer, or null when a person must supply one.
 */
function answerFor(
  field: FormField,
  overrides: Readonly<Record<string, string>>,
): string | null {
  const override = overrides[field.label];

  if (override !== undefined) {
    return override;
  }

  const label = field.label.toLowerCase();

  if (field.fieldType === "file") {
    return null;
  }

  if (/first name/u.test(label)) {
    return "Jane";
  }

  if (/last name/u.test(label)) {
    return "Doe";
  }

  if (/full name|^name$/u.test(label)) {
    return "Jane Doe";
  }

  if (/e-?mail/u.test(label)) {
    return "jane.doe@example.test";
  }

  if (/phone|telephone/u.test(label)) {
    return "5550100100";
  }

  if (/linkedin/u.test(label)) {
    return "https://example.test/jane-doe";
  }

  if (/\bcity\b/u.test(label)) {
    return "Toronto";
  }

  if (
    /\bstate\b|\bcountry\b|gender|current job title|\bage\b/u.test(label) &&
    field.options.length > 0
  ) {
    return field.options[0] ?? null;
  }

  if (/relocat|authoriz|legally able/u.test(label)) {
    return field.options.includes(positive)
      ? positive
      : (field.options[0] ?? null);
  }

  if (/sponsor/u.test(label)) {
    const no = field.options.find((option) => /^no\b/iu.test(option));

    return no ?? null;
  }

  if (/agree|consent|privacy/u.test(label)) {
    return positive;
  }

  if (/cover letter|message|why us/u.test(label)) {
    return "I would like to join the sample team.";
  }

  return null;
}

/**
 * Turns one read field into the approved answer a plan carries.
 *
 * @param field The field prep read.
 * @param overrides The family's own answers.
 * @returns The planned field, with its answer or null when a person must supply one.
 */
function toAdapterField(
  field: FormField,
  overrides: Readonly<Record<string, string>>,
): AdapterField {
  return {
    answer: answerFor(field, overrides),
    fieldName: field.fieldName,
    fieldType: field.fieldType,
    label: field.label,
    options: [...field.options],
    required: field.required,
  };
}

/**
 * Registers one family's fixture suite.
 *
 * @param family The family's adapter, fixture pages and HTTP read.
 */
export function describePortalFamily(family: PortalFamilyCase) {
  describeBrowser(`§10.2 ${family.ats} fixture suite`, () => {
    let board: PortalFixtureBoard;
    let extraBoard: PortalFixtureBoard;
    let captchaBoard: PortalFixtureBoard;
    let noFormBoard: PortalFixtureBoard;
    let driver: CamoufoxDriver;
    let profileDir: string;

    const { answers } = family;
    const overrides = answers ?? {};

    beforeAll(async () => {
      const { page } = family;

      board = await startPortalFixtureBoard([page]);
      extraBoard = await startPortalFixtureBoard([page], { variant: "extra" });
      captchaBoard = await startPortalFixtureBoard([page], {
        variant: "captcha",
      });
      noFormBoard = await startPortalFixtureBoard([page], { variant: "none" });

      profileDir = mkdtempSync(join(tmpdir(), `overture-${family.ats}-`));

      driver = new CamoufoxDriver({
        headless: "virtual",
        os: "linux",
        profileDir,
        windowSize: [1280, 900],
      });
    });

    afterAll(async () => {
      await driver.close();
      await Promise.all([
        board.close(),
        extraBoard.close(),
        captchaBoard.close(),
        noFormBoard.close(),
      ]);
      rmSync(profileDir, { force: true, recursive: true });
    });

    const planFor = async (
      served: PortalFixtureBoard,
    ): Promise<AdapterPlan> => {
      const fields = await family.readFields();
      const resumeField = fields.find((field) => field.fieldType === "file");

      return {
        fields: fields.map((field) => toAdapterField(field, overrides)),
        resume:
          resumeField === undefined
            ? null
            : {
                bytes: RESUME_BYTES,
                fieldName: resumeField.fieldName,
                filename: RESUME_FILENAME,
              },
        url: `${served.url}${family.page.jobPath}`,
      };
    };

    test("reads the board's form over HTTP, the way prep does", async () => {
      const fields = await family.readFields();

      expect(fields.length).toBeGreaterThan(0);
      expect(fields.filter((field) => field.fieldType === "file")).toHaveLength(
        1,
      );
      expect(
        fields.every((field) => field.label !== "" && field.fieldName !== ""),
      ).toBe(true);
    });

    test("fills the board's form, uploads the resume and verifies cleanly", async () => {
      const plan = await planFor(board);
      const page = await driver.open(plan.url);
      const filled = await family.adapter.fill(page, plan);

      expect(filled.formFound).toBe(true);
      expect(filled.failures).toEqual([]);
      expect(filled.filled).toBe(
        plan.fields.filter((field) => field.answer !== null).length + 1,
      );

      const verified = await family.adapter.verify(page, plan);

      expect(verified.problems).toEqual([]);
      expect(verified.outcome).toBe("ok");
      expect(verified.captcha).toEqual({ present: false, provider: null });

      // §2.8: the adapter fills, it never submits. The fixture board must see no submission at all.
      expect(board.state.submissions).toBe(0);
    });

    test("catches a value the DOM no longer matches (§10.4 diff mismatch)", async () => {
      const plan = await planFor(board);
      const page = await driver.open(plan.url);

      await family.adapter.fill(page, plan);

      const changed: AdapterField[] = plan.fields.map((field, index) =>
        index === 0 && field.answer !== null
          ? { ...field, answer: `${field.answer} changed` }
          : field,
      );

      const verified = await family.adapter.verify(page, {
        ...plan,
        fields: changed,
      });

      expect(verified.outcome).not.toBe("ok");
      expect(
        verified.problems.some((problem) => problem.kind === "value_mismatch"),
      ).toBe(true);
    });

    test("reports a required question the plan never covered", async () => {
      const plan = await planFor(extraBoard);
      const page = await driver.open(plan.url);

      await family.adapter.fill(page, plan);

      const verified = await family.adapter.verify(page, plan);

      expect(verified.outcome).toBe("needs_review");
      expect(
        verified.problems.some(
          (problem) =>
            problem.kind === "unexpected_required" &&
            problem.label === "What is your current job title?",
        ),
      ).toBe(true);
    });

    test("detects a captcha without solving it (§10.5)", async () => {
      const plan = await planFor(captchaBoard);
      const page = await driver.open(plan.url);

      await family.adapter.fill(page, plan);

      const verified = await family.adapter.verify(page, plan);

      expect(verified.captcha).toEqual({ present: true, provider: "hcaptcha" });
    });

    test("reports a page with no application form instead of filling nothing", async () => {
      const plan = await planFor(noFormBoard);
      const page = await driver.open(plan.url);

      expect(await family.adapter.fill(page, plan)).toEqual({
        failures: [],
        filled: 0,
        formFound: false,
        skipped: 0,
      });

      expect((await family.adapter.verify(page, plan)).outcome).not.toBe("ok");
    });

    test("recognises the board's confirmation after a submit (§10.2)", async () => {
      const plan = await planFor(board);
      const page = await driver.open(`${board.url}${family.page.applyPath}`);

      await page.evaluate(() => {
        for (const form of document.querySelectorAll<HTMLFormElement>(
          "form[data-fixture-form]",
        )) {
          form.noValidate = true;
        }
      });

      await page
        .locator("form[data-fixture-form] button[type='submit']")
        .first()
        .click();

      expect(await family.adapter.confirmation(page, plan.url)).toBe(true);
      expect(board.state.submissions).toBe(1);
    });
  });
}
