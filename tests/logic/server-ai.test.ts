import { describe, expect, test } from "bun:test";

import {
  batchModelsPriced,
  budgetDecision,
  budgetLeftMicros,
  CHARS_PER_TOKEN,
  estimateBatchCostMicros,
  estimateCostMicros,
  usageFromBatchResult,
  usageFromMessage,
} from "@overture/server/ai/budget";
import { costMicros, pricesFor } from "@overture/server/ai/models";
import {
  resultsUrlAllowed,
  upstreamBatchBody,
  upstreamMessageBody,
} from "@overture/server/routes/ai";
import { readCappedText } from "@overture/server/http";

const SENTINEL = "PROMPT_SENTINEL_DO_NOT_STORE";

/**
 * One batch member naming a model, for the pricing check.
 * @param model The model the batch asks Anthropic for.
 * @returns A minimal, well-formed batch request.
 */
function batchRequest(model: string) {
  return {
    custom_id: "c1",
    params: {
      messages: [{ role: "user", content: "hi" }],
      max_tokens: 10,
      model,
    },
  };
}

describe("§11.3 AI cost and budget", () => {
  test("haiku 5.5 is priced as its own row, not the generic haiku one", () => {
    expect(pricesFor("claude-haiku-5-5")?.inputPerMillionTokens).toBe(50_000);
    expect(pricesFor("claude-haiku-4")?.inputPerMillionTokens).toBe(500_000);
    expect(costMicros("claude-haiku-5-5", 1_000_000, 0)).toBe(50_000);
    expect(costMicros("claude-haiku-5-5", 0, 1_000_000)).toBe(250_000);
  });

  test("cost rounds up and an unknown model costs zero rather than crashing", () => {
    expect(costMicros("claude-haiku-5-5", 100, 50)).toBe(18);
    expect(costMicros("claude-unknown", 100, 50)).toBe(0);
  });

  test("the estimate upper-bounds input characters and the output ceiling", () => {
    const characters = CHARS_PER_TOKEN * 100;

    const estimate = estimateCostMicros({
      model: "claude-haiku-5-5",
      maxTokens: 50,
      messages: [{ role: "user", content: "a".repeat(characters) }],
    });

    // 100 input tokens at $0.05/M plus 50 output at $0.25/M = 5 + 13 micros.
    expect(estimate).toBe(18);
  });

  test("a batch estimate sums every request's ceiling", () => {
    const estimate = estimateBatchCostMicros({
      requests: [
        {
          custom_id: "c1",
          params: {
            model: "claude-haiku-5-5",
            max_tokens: 50,
            messages: [
              { role: "user", content: "a".repeat(CHARS_PER_TOKEN * 100) },
            ],
          },
        },
      ],
    });

    expect(estimate).toBe(18);
    expect(estimateBatchCostMicros({ nope: true })).toBe(0);
  });

  test("a batch may only name models the rate card prices", () => {
    expect(
      batchModelsPriced({ requests: [batchRequest("claude-haiku-5-5")] }),
    ).toBe(true);
    expect(
      batchModelsPriced({ requests: [batchRequest("claude-quantum-9")] }),
    ).toBe(false);
    expect(
      batchModelsPriced({
        requests: [
          batchRequest("claude-haiku-5-5"),
          batchRequest("claude-quantum-9"),
        ],
      }),
    ).toBe(false);
    expect(batchModelsPriced({ requests: [] })).toBe(false);
    expect(batchModelsPriced({ requests: "not-an-array" })).toBe(false);
    expect(batchModelsPriced({ nope: true })).toBe(false);
  });

  test("the month budget refuses a call that would cross the allowance", () => {
    expect(
      budgetDecision({
        budgetMicros: 1000,
        spentMicros: 900,
        estimateMicros: 100,
      }).allowed,
    ).toBe(true);
    expect(
      budgetDecision({
        budgetMicros: 1000,
        spentMicros: 900,
        estimateMicros: 101,
      }).allowed,
    ).toBe(false);
    expect(
      budgetDecision({
        budgetMicros: 1000,
        spentMicros: 1001,
        estimateMicros: 0,
      }).allowed,
    ).toBe(false);
  });

  test("the budget left never goes negative", () => {
    expect(budgetLeftMicros(1000, 18)).toBe(982);
    expect(budgetLeftMicros(1000, 2000)).toBe(0);
  });
});

describe("§16 upstream body caps", () => {
  test("returns a small body and refuses one over the ceiling", async () => {
    expect(await readCappedText(new Response("hello"), 10)).toBe("hello");
    expect(await readCappedText(new Response("0123456789"), 5)).toBeNull();
  });
});

describe("§11.3 metadata-only usage", () => {
  test("reads token counts from a message and discards the content", () => {
    const usage = usageFromMessage({
      id: "msg_1",
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: SENTINEL }],
      usage: { input_tokens: 100, output_tokens: 50 },
    });

    expect(usage).toEqual({
      model: "claude-haiku-5-5",
      tokensIn: 100,
      tokensOut: 50,
      costMicros: 18,
    });
    expect(Object.keys(usage ?? {}).toSorted()).toEqual([
      "costMicros",
      "model",
      "tokensIn",
      "tokensOut",
    ]);
    expect(JSON.stringify(usage)).not.toContain(SENTINEL);
  });

  test("reads a succeeded batch line and ignores errored or malformed ones", () => {
    const succeeded = usageFromBatchResult({
      custom_id: "c1",
      result: {
        type: "succeeded",
        message: {
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: SENTINEL }],
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      },
    });

    expect(succeeded).toMatchObject({
      tokensIn: 10,
      tokensOut: 5,
      costMicros: 2,
    });
    expect(JSON.stringify(succeeded)).not.toContain(SENTINEL);

    expect(
      usageFromBatchResult({ custom_id: "c2", result: { type: "errored" } }),
    ).toBeNull();
    expect(usageFromBatchResult({ result: "nonsense" })).toBeNull();
    expect(usageFromMessage({ not: "a message" })).toBeNull();
  });

  test("batch results may only be fetched from the configured Anthropic origin", () => {
    expect(
      resultsUrlAllowed(
        "https://api.anthropic.com/v1/messages/batches/b1/results",
        "https://api.anthropic.com",
      ),
    ).toBe(true);
    expect(
      resultsUrlAllowed(
        "https://storage.example.com/results",
        "https://api.anthropic.com",
      ),
    ).toBe(false);
    expect(
      resultsUrlAllowed(
        "https://user:pass@api.anthropic.com/results",
        "https://api.anthropic.com",
      ),
    ).toBe(false);
    expect(resultsUrlAllowed("not a url", "https://api.anthropic.com")).toBe(
      false,
    );
  });
});

describe("§11.3 no call thinks", () => {
  const off = { type: "disabled" } as const;

  test("a message goes upstream with thinking disabled", () => {
    const body = upstreamMessageBody({
      purpose: "prep_score",
      model: "claude-haiku-5-5",
      maxTokens: 400,
      system: "rubric",
      messages: [{ role: "user", content: "job" }],
    });

    expect(body).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 400,
      system: "rubric",
      messages: [{ role: "user", content: "job" }],
      thinking: off,
    });
  });

  test("every batch request goes upstream with thinking disabled, whatever it asked for", () => {
    const body = upstreamBatchBody({
      requests: [
        {
          ...batchRequest("claude-haiku-5-5"),
          params: {
            ...batchRequest("claude-haiku-5-5").params,
            thinking: { type: "adaptive" },
            output_config: { effort: "max" },
          },
        },
        { ...batchRequest("claude-haiku-5-5"), custom_id: "c2" },
      ],
    });

    expect(body).toEqual({
      requests: ["c1", "c2"].map((custom_id) => ({
        custom_id,
        params: {
          model: "claude-haiku-5-5",
          max_tokens: 10,
          messages: [{ role: "user", content: "hi" }],
          thinking: off,
        },
      })),
    });
  });

  test("a batch body the server cannot read is never forwarded", () => {
    expect(upstreamBatchBody({ requests: "not-an-array" })).toBeNull();
    expect(upstreamBatchBody({ requests: [{ custom_id: "c1" }] })).toBeNull();
  });
});
