/**
 * The canonical hash of the answers shown on a review card (`docs/SPEC.md` §6).
 *
 * The card sends this hash with Approve; the engine recomputes it from the answers it stored and refuses a
 * mismatch as stale. It is isolated here so the engine and the web card can swap to one shared helper when the
 * coordinated `@overture/shared` change lands, without touching the state machine.
 */

import { createHash } from "node:crypto";

import type { ApplicationAnswer } from "@overture/shared/api";

/**
 * Hashes every field the user saw: id, label, value, source and the ⚠️ flag.
 * @param answers The answers in any order.
 * @returns SHA-256 hex over the sorted, canonical answer list.
 */
export function hashAnswers(answers: readonly ApplicationAnswer[]): string {
  const canonical = answers
    .map((answer) => ({
      fieldId: answer.fieldId,
      label: answer.label,
      value: answer.value,
      source: answer.source,
      flagged: answer.flagged,
    }))
    .toSorted((left, right) => left.fieldId.localeCompare(right.fieldId));

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
