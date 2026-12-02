import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  ApplicationDetailSchema,
  DiagnosticsResponseSchema,
  hashAnswers as sharedHashAnswers,
} from "@overture/shared";
import type { ApplicationDetail } from "@overture/shared";

import { cardAnswers, cardAnswersHash } from "../../web/src/lib/p7-api.ts";
import {
  isEmptyRequired,
  isFileAnswer,
} from "../../web/src/lib/review-card.ts";
import { hashAnswers as webHashAnswers } from "../../web/src/lib/answers-hash.ts";

const WEB_LIB = new URL("../../web/src/lib/", import.meta.url);

/**
 * A minimal application detail as the engine sends it. `required` is deliberately absent on the first answer:
 * the shared contract leaves it optional, and the card must treat that as required (fail closed).
 */
const detail = ApplicationDetailSchema.parse({
  id: "app-1",
  jobId: "job-1",
  company: "Fixture Co",
  title: "Engineer",
  place: "Remote",
  ats: "greenhouse",
  state: "ready",
  score: 0.8,
  needsYouReason: null,
  stateChangedAt: "2026-12-01T10:00:00.000Z",
  submittedAt: null,
  applyUrl: "https://boards.example.test/job/1",
  approvedHash: null,
  answers: [
    {
      fieldId: "f-name",
      label: "Full name",
      value: "",
      source: "fact",
      flagged: false,
    },
    {
      fieldId: "f-hear",
      label: "How did you hear about us",
      value: "Job board",
      source: "guess",
      flagged: true,
      required: false,
    },
  ],
  documents: [],
  timeline: [],
});

describe("web uses the canonical @overture/shared contracts", () => {
  test("hashAnswers is synchronous and equals the shared hash", () => {
    const { answers } = detail;

    const hash = webHashAnswers(answers);

    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(hash).toBe(sharedHashAnswers(answers));
  });

  test("cardAnswersHash is synchronous and hashes the card's answers", () => {
    const hash = cardAnswersHash(detail);

    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(hash).toBe(sharedHashAnswers(cardAnswers(detail)));
  });

  test("a missing required flag still counts as required (fail closed)", () => {
    const [unflagged, explicitlyOptional] = cardAnswers(detail);

    expect(unflagged?.required).toBe(true);
    expect(explicitlyOptional?.required).toBe(false);
  });

  test("the shared application detail keeps required optional, and the card reads it as required", () => {
    const parsed = ApplicationDetailSchema.parse(detail);

    expect(parsed.answers[0]?.required).toBeUndefined();
    expect(cardAnswers(parsed)[0]?.required).toBe(true);
  });

  test("a file field reaches the card as an upload, so it is asked for as one", () => {
    const upload: ApplicationDetail = {
      ...detail,
      answers: [
        {
          fieldId: "f-resume",
          label: "Resume/CV",
          value: "",
          source: "blank",
          flagged: false,
          required: true,
          fieldType: "file",
        },
      ],
    };

    const [answer] = cardAnswers(upload);

    expect(answer?.fieldType).toBe("file");
    expect(answer === undefined ? false : isFileAnswer(answer)).toBe(true);
    expect(answer === undefined ? null : isEmptyRequired(answer)).toBe(true);
  });

  test("diagnostics parse the full bundle, not just its id", () => {
    expect(() =>
      DiagnosticsResponseSchema.parse({ bundleId: "b-1" }),
    ).toThrow();
  });

  test("web/src/lib does not redefine contract schemas that shared owns", () => {
    const canonical = [
      "OnboardingProgressSchema",
      "ResumeReviewSchema",
      "PlaceSchema",
      "PlacesSchema",
      "MatchCountSchema",
      "ApplicationDetailSchema",
      "HealthResponseSchema",
      "DiagnosticsResponseSchema",
    ];

    const files = ["onboarding-api.ts", "p7-api.ts", "answers-hash.ts"];

    for (const file of files) {
      const source = readFileSync(new URL(file, WEB_LIB), "utf8");

      const redefined = canonical.filter((name) =>
        new RegExp(`export const ${name}\\b\\s*=`, "u").test(source),
      );

      expect({ file, redefined }).toEqual({ file, redefined: [] });
      expect(source).not.toContain("crypto.subtle");
    }
  });
});
