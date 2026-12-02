import { describe, expect, test } from "bun:test";

import type { AdapterPlan } from "@overture/engine/ats";
import type { AnswerPlan } from "@overture/engine/prep/answer-plan";
import {
  adapterPlanFor,
  greenhousePostingFromUrl,
  isGreenhouseSubmitRequest,
  parseS1Profile,
  summaryMarkdown,
  tallyFields,
} from "@overture/engine/proofs/s1-fill-only";
import type { S1Report } from "@overture/engine/proofs/s1-fill-only";

/**
 * Proof S1 (`docs/SPEC.md` §10.3–§10.5, §21): the rehearsal reads real forms, fills them and never submits.
 * These are the pure parts; the live run is `bun run s1:fill-only` on a machine with the pinned browser.
 */
describe("S1 fill-only rehearsal", () => {
  test("reads the posting out of every Greenhouse URL shape", () => {
    expect(
      greenhousePostingFromUrl(
        "https://job-boards.greenhouse.io/sampleco/jobs/7006005001",
      ),
    ).toEqual({
      country: null,
      postingId: "7006005001",
      region: "us",
      tenant: "sampleco",
    });

    expect(
      greenhousePostingFromUrl(
        "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
      ),
    ).toMatchObject({ postingId: "7006005001", tenant: "sampleco" });

    expect(
      greenhousePostingFromUrl(
        "https://job-boards.eu.greenhouse.io/sampleco/jobs/7006005001",
      ),
    ).toMatchObject({ region: "eu" });

    expect(
      greenhousePostingFromUrl("https://boards.greenhouse.io/sampleco/jobs/1"),
    ).toMatchObject({ postingId: "1", tenant: "sampleco" });

    expect(greenhousePostingFromUrl("https://example.test/jobs/1")).toBeNull();
    expect(greenhousePostingFromUrl("not a url")).toBeNull();
    expect(
      greenhousePostingFromUrl(
        "https://job-boards.greenhouse.io/embed/job_app",
      ),
    ).toBeNull();
  });

  test("blocks every application-shaped request and nothing else", () => {
    expect(
      isGreenhouseSubmitRequest(
        "https://boards.greenhouse.io/sampleco/jobs/1",
        "POST",
      ),
    ).toBe(true);
    expect(
      isGreenhouseSubmitRequest(
        "https://boards-api.greenhouse.io/v1/boards/sampleco/jobs/1",
        "POST",
      ),
    ).toBe(true);
    expect(
      isGreenhouseSubmitRequest(
        "https://job-boards.greenhouse.io/embed/job_app?for=a&token=1",
        "post",
      ),
    ).toBe(true);

    expect(
      isGreenhouseSubmitRequest(
        "https://boards.greenhouse.io/sampleco/jobs/1",
        "GET",
      ),
    ).toBe(false);
    expect(
      isGreenhouseSubmitRequest(
        "https://grnhse-prod-jben-us-east-1.s3.amazonaws.com/",
        "POST",
      ),
    ).toBe(false);
    expect(isGreenhouseSubmitRequest("https://example.test/x", "POST")).toBe(
      false,
    );
  });

  test("maps an approved answer plan onto the adapter plan", () => {
    const plan = {
      approvable: true,
      deferred: false,
      fields: [
        {
          blocked: null,
          factKey: "email",
          field: {
            fieldId: "email",
            fieldName: "email",
            fieldType: "email",
            label: "Email",
            options: [],
            position: 0,
            required: true,
          },
          flagged: false,
          kind: "fact",
          mapper: "rules",
          source: "fact",
          value: "jordan.avery@example.test",
        },
      ],
      needsWriting: [],
    } satisfies AnswerPlan;

    const adapter = adapterPlanFor({
      plan,
      resume: {
        bytes: new Uint8Array([1, 2, 3]),
        filename: "jordan-avery-resume.pdf",
      },
      url: "https://job-boards.greenhouse.io/embed/job_app?for=a&token=1",
    });

    expect(adapter.fields).toEqual([
      {
        answer: "jordan.avery@example.test",
        fieldName: "email",
        fieldType: "email",
        label: "Email",
        options: [],
        required: true,
      },
    ]);
    expect(adapter.resume).toMatchObject({
      fieldName: null,
      filename: "jordan-avery-resume.pdf",
    });
  });

  test("counts correct, wrong and missed answers for the proof record", () => {
    const plan: AdapterPlan = {
      fields: [
        {
          answer: "Jane",
          fieldName: "first_name",
          fieldType: "text",
          label: "First Name",
          options: [],
          required: true,
        },
        {
          answer: null,
          fieldName: "question_1",
          fieldType: "select",
          label: "Are you cleared?",
          options: ["Yes", "No"],
          required: true,
        },
      ],
      resume: null,
      url: "https://job-boards.greenhouse.io/embed/job_app?for=a&token=1",
    };

    expect(
      tallyFields(plan, [
        {
          answer: null,
          fieldName: "question_1",
          kind: "unexpected_required",
        },
      ]),
    ).toEqual({
      correct: 1,
      missed: ["question_1"],
      wrong: 0,
    });

    expect(
      tallyFields(plan, [
        { answer: "Grace", fieldName: "first_name", kind: "value_mismatch" },
      ]),
    ).toEqual({
      correct: 0,
      missed: ["question_1"],
      wrong: 1,
    });
  });

  test("does not count the uploaded resume as a missed answer", () => {
    const plan: AdapterPlan = {
      fields: [
        {
          answer: null,
          fieldName: "resume",
          fieldType: "file",
          label: "Resume/CV",
          options: [],
          required: true,
        },
      ],
      resume: {
        bytes: new Uint8Array([1]),
        fieldName: null,
        filename: "jordan-avery-resume.pdf",
      },
      url: "https://job-boards.greenhouse.io/embed/job_app?for=a&token=1",
    };

    expect(tallyFields(plan, [])).toEqual({
      correct: 1,
      missed: [],
      wrong: 0,
    });
  });

  test("parses a profile file and refuses one without a resume", () => {
    const parsed = parseS1Profile(
      JSON.stringify({
        facts: {
          email: "jordan.avery@example.test",
          legal_name: "Jordan Avery",
        },
        resume: "/home/example/resume.pdf",
        scopedFacts: { "work_auth:CA": "Yes" },
      }),
    );

    expect(parsed.resumePath).toBe("/home/example/resume.pdf");
    expect(parsed.profile.facts.email).toBe("jordan.avery@example.test");
    expect(parsed.profile.scopedFacts?.["work_auth:CA"]).toBe("Yes");

    expect(() => parseS1Profile(JSON.stringify({ facts: {} }))).toThrow();
  });

  test("summarises the report with the guard numbers the proof records", () => {
    const report: S1Report = {
      at: "2026-12-02T00:00:00.000Z",
      forms: [
        {
          error: null,
          failures: [],
          fields: { correct: 8, missed: [], wrong: 0 },
          filled: 9,
          formFields: 9,
          guard: { blockedRequests: [], submitClicks: 0, submitEvents: 0 },
          posting: {
            country: "US",
            postingId: "7006005001",
            region: "us",
            tenant: "sampleco",
          },
          screenshot: "/tmp/shot.png",
          skipped: 0,
          timing: { fillMs: 1000, readMs: 10, totalMs: 2000, verifyMs: 10 },
          url: "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
          verification: {
            captcha: { present: false, provider: null },
            outcome: "ok",
            problems: [],
          },
          window: null,
        },
      ],
      kind: "s1-fill-only",
      passed: true,
    };

    const text = summaryMarkdown(report);

    expect(text).toContain("PASS");
    expect(text).toContain("sampleco/7006005001");
    expect(text).toContain("No submit control was clicked");
  });
});
