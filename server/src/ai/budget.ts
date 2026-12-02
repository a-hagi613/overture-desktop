/**
 * The per-account monthly AI budget (`docs/SPEC.md` §11.3, ported from Overture's `platform/llm/budget.ts` and
 * `caps.ts`).
 *
 * The Worker approves or refuses a call before it reaches Anthropic and records only token counts and a computed
 * cost afterwards. Prompt and response bodies never enter this module, the database or a log line (§2 rule 6, §16).
 */

import { z } from "zod";

import type { JsonPayload } from "../crypto.ts";
import { costMicros, pricesFor } from "./models.ts";

/** A rough English token is four characters; the estimate is only ever an upper bound for the budget gate. */
export const CHARS_PER_TOKEN = 4;

export interface AiMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiCallRequest {
  model: string;
  maxTokens: number;
  system?: string | undefined;
  messages: readonly AiMessage[];
}

const messageResponseSchema = z
  .object({
    model: z.string().min(1),
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
      })
      .loose(),
  })
  .loose();

const batchEstimateSchema = z
  .object({
    requests: z.array(
      z
        .object({
          params: z
            .object({
              model: z.string().min(1),
              max_tokens: z.number().int().positive().optional(),
              system: z.string().optional(),
              messages: z.array(
                z
                  .object({
                    role: z.enum(["user", "assistant"]),
                    content: z.string(),
                  })
                  .loose(),
              ),
            })
            .loose(),
        })
        .loose(),
    ),
  })
  .loose();

const batchResultSchema = z
  .object({
    result: z
      .object({
        type: z.literal("succeeded"),
        message: messageResponseSchema,
      })
      .loose(),
  })
  .loose();

/**
 * A conservative estimate of what one call could cost, from its size and its output ceiling.
 * @param call The request the engine sent.
 * @returns The estimate in micros.
 */
export function estimateCostMicros(call: AiCallRequest): number {
  const characters =
    (call.system?.length ?? 0) +
    call.messages.reduce((total, message) => total + message.content.length, 0);

  const tokensIn = Math.ceil(characters / CHARS_PER_TOKEN);
  const tokensOut = Math.max(call.maxTokens, 0);

  return costMicros(call.model, tokensIn, tokensOut);
}

/**
 * A conservative estimate of what one batch submission could cost, summed over its requests.
 * @param body The batch request body.
 * @returns The estimate in micros, zero when the body is not a batch request.
 */
export function estimateBatchCostMicros(body: JsonPayload): number {
  const parsed = batchEstimateSchema.safeParse(body);

  if (!parsed.success) {
    return 0;
  }

  return parsed.data.requests.reduce(
    (total, request) =>
      total +
      estimateCostMicros({
        model: request.params.model,
        maxTokens: request.params.max_tokens ?? 1024,
        system: request.params.system,
        messages: request.params.messages,
      }),
    0,
  );
}

/**
 * Whether every model in a batch is on the rate card.
 *
 * A batch the budget cannot price would be forwarded with a zero estimate and recorded at zero cost, so it would
 * never be refused however much it spent. Only a well-formed, non-empty batch whose every request names a priced
 * model may be forwarded.
 * @param body The parsed batch request body.
 * @returns True only for a batch the budget can price.
 */
export function batchModelsPriced(body: JsonPayload): boolean {
  const parsed = batchEstimateSchema.safeParse(body);

  if (!parsed.success || parsed.data.requests.length === 0) {
    return false;
  }

  return parsed.data.requests.every((request) =>
    isPricedModel(request.params.model),
  );
}

export interface BudgetDecision {
  allowed: boolean;
  /** What the account has already spent this month. */
  spentMicros: number;
  budgetMicros: number;
  estimateMicros: number;
}

/**
 * Whether one call fits inside the month's allowance.
 * @param input The allowance, the month's spend and the call's estimate.
 * @returns The decision and its numbers, for the 429 and `/v1/me`.
 */
export function budgetDecision(input: {
  budgetMicros: number;
  spentMicros: number;
  estimateMicros: number;
}): BudgetDecision {
  const budgetMicros = Math.max(0, Math.floor(input.budgetMicros));
  const spentMicros = Math.max(0, Math.floor(input.spentMicros));
  const estimateMicros = Math.max(0, Math.floor(input.estimateMicros));

  return {
    allowed: spentMicros + estimateMicros <= budgetMicros,
    spentMicros,
    budgetMicros,
    estimateMicros,
  };
}

/**
 * The allowance left in the month, never negative.
 * @param budgetMicros The month's allowance.
 * @param spentMicros The month's spend.
 * @returns The remainder.
 */
export function budgetLeftMicros(
  budgetMicros: number,
  spentMicros: number,
): number {
  return Math.max(Math.floor(budgetMicros) - Math.floor(spentMicros), 0);
}

export interface AiUsageMetadata {
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
}

/**
 * Reads the token counts from one Anthropic message response, keeping only the numbers.
 * @param body The parsed response body.
 * @returns The counts, or null when the body is not an Anthropic message.
 */
export function usageFromMessage(body: JsonPayload): AiUsageMetadata | null {
  const parsed = messageResponseSchema.safeParse(body);

  if (!parsed.success) {
    return null;
  }

  const tokensIn = parsed.data.usage.input_tokens;
  const tokensOut = parsed.data.usage.output_tokens;

  return {
    model: parsed.data.model,
    tokensIn,
    tokensOut,
    costMicros: costMicros(parsed.data.model, tokensIn, tokensOut),
  };
}

/**
 * Reads the token counts from one Anthropic batch result line.
 * @param line The parsed JSONL line.
 * @returns The counts, or null for a line that carries no message.
 */
export function usageFromBatchResult(
  line: JsonPayload,
): AiUsageMetadata | null {
  const parsed = batchResultSchema.safeParse(line);

  if (!parsed.success) {
    return null;
  }

  const { message } = parsed.data.result;

  return usageFromMessage({
    model: message.model,
    usage: {
      input_tokens: message.usage.input_tokens,
      output_tokens: message.usage.output_tokens,
    },
  });
}

/**
 * Whether the rate card knows a model, used only to warn the owner, never to log a body.
 * @param model The model name.
 * @returns True when its prices are known.
 */
export function isPricedModel(model: string): boolean {
  return pricesFor(model) !== null;
}
