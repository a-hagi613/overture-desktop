import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { hashAnswers, sha256Hex } from "@overture/shared/api";
import type { ApplicationAnswer } from "@overture/shared/api";

import { hashAnswers as engineHashAnswers } from "../../engine/src/core/answers-hash.ts";

const nameAnswer: ApplicationAnswer = {
  fieldId: "f_name",
  label: "Full name",
  value: "Ada Lovelace",
  source: "fact",
  flagged: false,
  required: true,
};

const hearAnswer: ApplicationAnswer = {
  fieldId: "f_hear",
  label: "How did you hear about us",
  value: "Job board",
  source: "guess",
  flagged: true,
};

const whyAnswer: ApplicationAnswer = {
  fieldId: "f_why",
  label: "Why us?",
  value: "Because the problems are real.",
  source: "writing",
  flagged: false,
};

const answers: readonly ApplicationAnswer[] = [
  nameAnswer,
  hearAnswer,
  whyAnswer,
];

/**
 * The canonical JSON the hash covers, built here from the spec rather than from the implementation.
 * @param list The answers in any order.
 * @returns The canonical JSON string, sorted by field id.
 */
function canonicalJson(list: readonly ApplicationAnswer[]): string {
  return JSON.stringify(
    [...list]
      .map((answer) => ({
        fieldId: answer.fieldId,
        label: answer.label,
        value: answer.value,
        source: answer.source,
        flagged: answer.flagged,
      }))
      .toSorted((left, right) => left.fieldId.localeCompare(right.fieldId)),
  );
}

/**
 * SHA-256 hex through Node's native implementation, the byte-for-byte oracle.
 * @param text The text to hash.
 * @returns The hex digest.
 */
function nodeSha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("§6 shared synchronous answers hash", () => {
  test("matches node:crypto byte for byte", () => {
    expect(hashAnswers(answers)).toBe(nodeSha256(canonicalJson(answers)));
  });

  test("is independent of the order the answers arrive in", () => {
    const shuffled: readonly ApplicationAnswer[] = [
      whyAnswer,
      nameAnswer,
      hearAnswer,
    ];

    expect(hashAnswers(shuffled)).toBe(hashAnswers(answers));
    expect(hashAnswers(shuffled)).toBe(nodeSha256(canonicalJson(answers)));
  });

  test("hashes exactly the five canonical fields, ignoring required", () => {
    const withoutRequired: ApplicationAnswer = {
      fieldId: "f_name",
      label: "Full name",
      value: "Ada Lovelace",
      source: "fact",
      flagged: false,
    };

    expect(hashAnswers([nameAnswer])).toBe(hashAnswers([withoutRequired]));
  });

  test("changes when any hashed field changes", () => {
    const base = hashAnswers(answers);

    for (const changed of [
      { ...nameAnswer, label: "Legal name" },
      { ...nameAnswer, value: "Ada Byron" },
      { ...nameAnswer, source: "user" as const },
      { ...nameAnswer, flagged: true },
    ]) {
      expect(hashAnswers([changed, hearAnswer, whyAnswer])).not.toBe(base);
    }
  });

  test("handles empty input and multi-byte text", () => {
    expect(hashAnswers([])).toBe(nodeSha256("[]"));

    const unicode: readonly ApplicationAnswer[] = [
      {
        fieldId: "f_city",
        label: "Stadt",
        value: "München — 東京 🚀",
        source: "fact",
        flagged: false,
      },
    ];

    expect(hashAnswers(unicode)).toBe(nodeSha256(canonicalJson(unicode)));
  });

  test("matches node:crypto across every padding boundary", () => {
    // Lengths 55–65 cross the 56-byte length field and the 64-byte block edge.
    for (let length = 0; length <= 130; length += 1) {
      const text = "a".repeat(length);

      expect(sha256Hex(text)).toBe(nodeSha256(text));
    }
  });

  test("the engine's helper delegates to the shared implementation", () => {
    expect(engineHashAnswers(answers)).toBe(hashAnswers(answers));
  });
});
