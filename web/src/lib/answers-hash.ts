/**
 * The answers hash the review card sends with Approve (`docs/SPEC.md` §6).
 *
 * This is the browser twin of `engine/src/core/answers-hash.ts`. The two must stay byte-for-byte identical; the
 * parity test in `tests/logic/answers-hash-parity.test.ts` fails if they drift. It moves to one shared helper when
 * the coordinated `@overture/shared` change lands.
 */

export interface HashableAnswer {
  fieldId: string;
  label: string;
  value: string;
  source: string;
  flagged: boolean;
}

/**
 * @param answers The answers the card shows, in any order.
 * @returns SHA-256 hex over the canonical, sorted answer list, matching the engine.
 */
export async function hashAnswers(
  answers: readonly HashableAnswer[],
): Promise<string> {
  const canonical = answers
    .map((answer) => ({
      fieldId: answer.fieldId,
      label: answer.label,
      value: answer.value,
      source: answer.source,
      flagged: answer.flagged,
    }))
    .toSorted((left, right) => left.fieldId.localeCompare(right.fieldId));

  const bytes = new TextEncoder().encode(JSON.stringify(canonical));
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
