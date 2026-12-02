import { describe, expect, test } from "bun:test";

import type { ApplicationAnswer } from "@overture/shared/api";

import type { AdapterVerification } from "../../engine/src/ats/index.ts";
import { hashAnswers } from "../../engine/src/core/answers-hash.ts";
import { describeDiff, preSubmitDiff } from "../../engine/src/submit/diff.ts";

const JANE: ApplicationAnswer = {
  fieldId: "first_name",
  flagged: false,
  label: "First Name",
  required: true,
  source: "fact",
  value: "Jane",
};

const ANSWERS: ApplicationAnswer[] = [
  JANE,
  {
    fieldId: "email",
    flagged: false,
    label: "Email",
    required: true,
    source: "fact",
    value: "jane.doe@example.test",
  },
];

const CLEAN: AdapterVerification = {
  captcha: { present: false, provider: null },
  outcome: "ok",
  problems: [],
};

const JOB = {
  ats: "greenhouse" as const,
  postingId: "123",
  tenant: "sampleco",
};

const LIVE =
  "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=123";

/** §10.4: only an empty diff may submit. */
describe("§10.4 the pre-submit diff", () => {
  test("is empty when the hash, the live form and the job identity agree", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: hashAnswers(ANSWERS),
      job: JOB,
      liveUrl: LIVE,
      verification: CLEAN,
    });

    expect(diff).toEqual({ empty: true, problems: [] });
  });

  test("refuses when the stored answers no longer match the approved hash", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: hashAnswers([{ ...JANE, value: "Janet" }]),
      job: JOB,
      liveUrl: LIVE,
      verification: CLEAN,
    });

    expect(diff.empty).toBe(false);
    expect(diff.problems.map((problem) => problem.kind)).toContain(
      "approval_changed",
    );
  });

  test("refuses when no approval hash is stored", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: null,
      job: JOB,
      liveUrl: LIVE,
      verification: CLEAN,
    });

    expect(diff.problems.map((problem) => problem.kind)).toContain(
      "unstored_approval",
    );
  });

  test("refuses every adapter problem, naming the field and never its value", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: hashAnswers(ANSWERS),
      job: JOB,
      liveUrl: LIVE,
      verification: {
        captcha: { present: false, provider: null },
        outcome: "form_changed",
        problems: [
          {
            answer: "Janet",
            fieldName: "first_name",
            fieldType: "text",
            kind: "value_mismatch",
            label: "First Name",
            options: [],
            unexpected: false,
          },
          {
            answer: null,
            fieldName: null,
            fieldType: "text",
            kind: "unexpected_required",
            label: "New question",
            options: [],
            unexpected: true,
          },
        ],
      },
    });

    expect(diff.empty).toBe(false);
    expect(diff.problems).toHaveLength(2);
    expect(describeDiff(diff)).toBe("form_problem:first_name, form_problem:-");
    expect(JSON.stringify(diff)).not.toContain("Janet");
  });

  test("refuses a live page that identifies a different posting", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: hashAnswers(ANSWERS),
      job: JOB,
      liveUrl:
        "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=999",
      verification: CLEAN,
    });

    expect(diff.empty).toBe(false);
    expect(diff.problems[0]?.kind).toBe("identity_mismatch");
  });

  test("exempts a fixture host from the identity comparison", () => {
    const diff = preSubmitDiff({
      answers: ANSWERS,
      approvedHash: hashAnswers(ANSWERS),
      job: JOB,
      liveUrl: "http://127.0.0.1:41000/embed/job_app?for=sampleco&token=123",
      verification: CLEAN,
    });

    expect(diff.empty).toBe(true);
  });
});
