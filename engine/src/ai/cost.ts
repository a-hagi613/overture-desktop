/**
 * A conservative cost estimate for one engine AI call, used only by the local testing cap (issue #65).
 *
 * The estimate deliberately avoids the response: the cap has to decide before the call is sent, so it counts an
 * upper bound from the prompt size and the output ceiling. The rate card mirrors `server/src/ai/models.ts` for the
 * one model `docs/SPEC.md` pins, `claude-haiku-5-5`; it is never a billing source of truth.
 */

/** A rough English token is four characters; the estimate is only ever an upper bound. */
export const CHARS_PER_ESTIMATED_TOKEN = 4;

/** Haiku 5-5 input price, in micros of a US dollar per million tokens. */
const INPUT_MICROS_PER_MILLION_TOKENS = 50_000;

/** Haiku 5-5 output price, in micros of a US dollar per million tokens. */
const OUTPUT_MICROS_PER_MILLION_TOKENS = 250_000;

/** The text fields that decide a call's size. */
export interface CostedCall {
  maxTokens: number;
  system?: string | undefined;
  user: string;
}

/**
 * What one call could cost at most, in micros of a US dollar.
 * @param call The prompt and its output ceiling.
 * @returns The rounded-up estimate.
 */
export function estimateCallMicros(call: CostedCall): number {
  const characters = (call.system?.length ?? 0) + call.user.length;
  const tokensIn = Math.ceil(characters / CHARS_PER_ESTIMATED_TOKEN);
  const tokensOut = Math.max(0, Math.floor(call.maxTokens));

  return Math.ceil(
    (tokensIn * INPUT_MICROS_PER_MILLION_TOKENS +
      tokensOut * OUTPUT_MICROS_PER_MILLION_TOKENS) /
      1_000_000,
  );
}

/**
 * What one batch submission could cost at most, summed over its members.
 * @param calls The batch members.
 * @returns The rounded-up estimate.
 */
export function estimateBatchMicros(calls: readonly CostedCall[]): number {
  let total = 0;

  for (const call of calls) {
    total += estimateCallMicros(call);
  }

  return total;
}
