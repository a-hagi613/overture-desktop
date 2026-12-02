/**
 * Anthropic model pricing, ported and trimmed from Overture's `platform/llm/models.ts` (`docs/SPEC.md` §18).
 *
 * Only the one model the spec pins is exposed to clients; the rate card keeps the other Claude families so a
 * later pin is a one-line change, and an unknown model is recorded at zero cost rather than crashing a request.
 */

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";

export interface TokenPricesMicros {
  inputPerMillionTokens: number;
  cacheReadPerMillionTokens: number;
  cacheWritePerMillionTokens: number;
  outputPerMillionTokens: number;
}

interface PriceRow {
  prefix: string;
  prices: TokenPricesMicros;
}

const PRICES_MICROS: readonly PriceRow[] = [
  {
    prefix: "claude-haiku-5-5",
    prices: {
      inputPerMillionTokens: 50_000,
      cacheReadPerMillionTokens: 5000,
      cacheWritePerMillionTokens: 62_500,
      outputPerMillionTokens: 250_000,
    },
  },
  {
    prefix: "claude-haiku",
    prices: {
      inputPerMillionTokens: 500_000,
      cacheReadPerMillionTokens: 50_000,
      cacheWritePerMillionTokens: 625_000,
      outputPerMillionTokens: 2_500_000,
    },
  },
  {
    prefix: "claude-sonnet",
    prices: {
      inputPerMillionTokens: 1_500_000,
      cacheReadPerMillionTokens: 150_000,
      cacheWritePerMillionTokens: 1_875_000,
      outputPerMillionTokens: 7_500_000,
    },
  },
  {
    prefix: "claude-opus",
    prices: {
      inputPerMillionTokens: 2_500_000,
      cacheReadPerMillionTokens: 250_000,
      cacheWritePerMillionTokens: 3_125_000,
      outputPerMillionTokens: 12_500_000,
    },
  },
];

/**
 * The rate card for a model, matching the longest known prefix so `claude-haiku-5-5` never falls back to the
 * generic haiku row.
 * @param model The model name Anthropic uses.
 * @returns Its token prices, or null for a model the card does not know.
 */
export function pricesFor(model: string): TokenPricesMicros | null {
  let matched: PriceRow | undefined;

  for (const candidate of PRICES_MICROS) {
    if (
      model.startsWith(candidate.prefix) &&
      (matched === undefined || candidate.prefix.length > matched.prefix.length)
    ) {
      matched = candidate;
    }
  }

  return matched?.prices ?? null;
}

/**
 * What one call cost, rounded up to a whole micro-dollar.
 * @param model The model that answered.
 * @param tokensIn Input tokens Anthropic reported.
 * @param tokensOut Output tokens Anthropic reported.
 * @returns The cost in micros, zero for an unpriced model.
 */
export function costMicros(
  model: string,
  tokensIn: number,
  tokensOut: number,
): number {
  const prices = pricesFor(model);

  if (prices === null) {
    return 0;
  }

  const input = Math.max(0, Math.floor(tokensIn));
  const output = Math.max(0, Math.floor(tokensOut));

  return Math.ceil(
    (input * prices.inputPerMillionTokens +
      output * prices.outputPerMillionTokens) /
      1_000_000,
  );
}
