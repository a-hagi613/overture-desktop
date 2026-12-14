/**
 * The Anthropic pass-through (`docs/SPEC.md` §11.3).
 *
 * The server holds the only API key. A call is refused before it leaves when the account's month is over budget,
 * and afterwards only `{purpose, model, tokens_in, tokens_out, cost_micros, at}` is written. Prompt and response
 * bodies are relayed and dropped; they are never logged, stored or echoed into an error.
 *
 * Every upstream request turns thinking off (owner, 2026-12-14). Haiku 5.5 thinks by default and thinking counts
 * toward `max_tokens`, so a short reply was cut off before its answer. The server builds each upstream body from the
 * fields it knows, so a caller cannot turn thinking back on.
 */

import { Hono } from "hono";
import { z } from "zod";

import {
  AiMessagesRequestSchema,
  AiPurposeSchema,
} from "@overture/shared/server-api";
import type { AiMessagesRequest } from "@overture/shared/server-api";

import { anthropicConfig, monthlyAiBudgetMicros } from "../env.ts";
import type { ServerEnv } from "../env.ts";
import {
  batchModelsPriced,
  budgetDecision,
  estimateBatchCostMicros,
  estimateCostMicros,
  usageFromBatchResult,
  usageFromMessage,
} from "../ai/budget.ts";
import { monthSpendMicros, recordUsage } from "../ai/usage-store.ts";
import { utcMonth } from "../quota.ts";
import { aiRateLimit } from "../auth/rate-limit-policy.ts";
import { readCappedText } from "../http.ts";
import { parseJsonPayload } from "../crypto.ts";
import type { JsonPayload } from "../crypto.ts";
import {
  fail,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";

const MAX_MESSAGE_RESPONSE_BYTES = 1_000_000;
const MAX_BATCH_RESPONSE_BYTES = 8_000_000;

const batchStatusSchema = z
  .object({
    id: z.string().min(1),
    processing_status: z.string().min(1),
    results_url: z.string().nullable().optional(),
  })
  .loose();

const ANTHROPIC_VERSION = "2023-06-01";

const THINKING_OFF = { type: "disabled" } as const;

interface AnthropicMessageRequest {
  model: string;
  max_tokens: number;
  system?: string;
  messages: readonly { role: string; content: string }[];
  thinking: typeof THINKING_OFF;
}

/** The fields of one batch member the server forwards; every other field is dropped. */
const upstreamBatchSchema = z.object({
  requests: z.array(
    z.object({
      custom_id: z.string().min(1),
      params: z.object({
        model: z.string().min(1),
        max_tokens: z.number().int().positive(),
        system: z.string().optional(),
        messages: z.array(
          z.object({
            role: z.enum(["user", "assistant"]),
            content: z.string(),
          }),
        ),
      }),
    }),
  ),
});

/**
 * The body sent to Anthropic for one `/v1/ai/messages` call.
 * @param body The validated request the engine sent.
 * @returns The Anthropic request, with thinking off.
 */
export function upstreamMessageBody(
  body: AiMessagesRequest,
): AnthropicMessageRequest {
  const upstream: AnthropicMessageRequest = {
    model: body.model,
    max_tokens: body.maxTokens,
    messages: body.messages,
    thinking: THINKING_OFF,
  };

  if (body.system !== undefined) {
    upstream.system = body.system;
  }

  return upstream;
}

/**
 * The body sent to Anthropic for a batch: each member keeps its id, model, budget and text, with thinking off.
 * @param raw The parsed batch body.
 * @returns The Anthropic batch, or null when the body is not one.
 */
export function upstreamBatchBody(raw: JsonPayload) {
  const parsed = upstreamBatchSchema.safeParse(raw);

  return parsed.success
    ? {
        requests: parsed.data.requests.map((request) => ({
          custom_id: request.custom_id,
          params: { ...request.params, thinking: THINKING_OFF },
        })),
      }
    : null;
}

function anthropicHeaders(apiKey: string) {
  return {
    "content-type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
  };
}

/**
 * Refuses a result URL that points outside the configured Anthropic origin, so a compromised or malformed batch
 * response can never make the Worker fetch an internal address.
 * @param candidate The URL Anthropic returned.
 * @param baseUrl The configured Anthropic base URL.
 * @returns True when the URL is on the same origin as the API.
 */
export function resultsUrlAllowed(candidate: string, baseUrl: string): boolean {
  try {
    const url = new URL(candidate);
    const base = new URL(baseUrl);

    return (
      url.origin === base.origin && url.username === "" && url.password === ""
    );
  } catch {
    return false;
  }
}

/**
 * Registers the AI routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function aiRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.post("/v1/ai/messages", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = aiRateLimit(context, `ai:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const anthropic = anthropicConfig(context.env);

    if (anthropic === null) {
      return fail(c, 503, "ai_unavailable");
    }

    const body = await readJson(c, AiMessagesRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const now = context.now();

    const spend = monthSpendMicros(context.db, account.user.id, utcMonth(now));

    const decision = budgetDecision({
      budgetMicros: monthlyAiBudgetMicros(context.env),
      spentMicros: spend,
      estimateMicros: estimateCostMicros(body.data),
    });

    if (!decision.allowed) {
      return c.json(
        {
          error: "ai_budget",
          reason: "ai_budget",
          budgetMicros: decision.budgetMicros,
          spentMicros: decision.spentMicros,
        },
        429,
      );
    }

    let upstream: Response;

    try {
      upstream = await fetch(`${anthropic.baseUrl}/v1/messages`, {
        method: "POST",
        headers: anthropicHeaders(anthropic.apiKey),
        body: JSON.stringify(upstreamMessageBody(body.data)),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      return fail(c, 502, "ai_unreachable");
    }

    const text = await readCappedText(upstream, MAX_MESSAGE_RESPONSE_BYTES);

    if (text === null) {
      return fail(c, 502, "ai_response_too_large");
    }

    if (!upstream.ok) {
      return new Response(text, {
        status: upstream.status,
        headers: {
          "content-type":
            upstream.headers.get("content-type") ?? "application/json",
        },
      });
    }

    const parsed = parseJsonPayload(text);

    if (parsed === null) {
      return fail(c, 502, "ai_invalid_response");
    }

    const usage = usageFromMessage(parsed);

    if (usage !== null) {
      recordUsage(context.db, {
        userId: account.user.id,
        purpose: body.data.purpose,
        usage,
        nowMs: now,
      });
    }

    return new Response(text, {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  app.post("/v1/ai/batches", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = aiRateLimit(context, `ai:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const anthropic = anthropicConfig(context.env);

    if (anthropic === null) {
      return fail(c, 503, "ai_unavailable");
    }

    const purpose = AiPurposeSchema.safeParse(
      c.req.query("purpose") ?? "prep_score",
    );

    if (!purpose.success) {
      return fail(c, 400, "invalid_request");
    }

    let rawText: string;

    try {
      rawText = await c.req.text();
    } catch {
      return fail(c, 400, "invalid_json");
    }

    const raw = parseJsonPayload(rawText);

    if (raw === null) {
      return fail(c, 400, "invalid_json");
    }

    // A batch whose models the rate card does not know would be estimated at zero and never refused: refuse it
    // before it reaches Anthropic rather than let it bypass the month's budget (§11.3).
    if (!batchModelsPriced(raw)) {
      return fail(c, 400, "invalid_request");
    }

    const spend = monthSpendMicros(
      context.db,
      account.user.id,
      utcMonth(context.now()),
    );

    if (
      !budgetDecision({
        budgetMicros: monthlyAiBudgetMicros(context.env),
        spentMicros: spend,
        estimateMicros: estimateBatchCostMicros(raw),
      }).allowed
    ) {
      return c.json({ error: "ai_budget", reason: "ai_budget" }, 429);
    }

    const upstreamBatch = upstreamBatchBody(raw);

    if (upstreamBatch === null) {
      return fail(c, 400, "invalid_request");
    }

    let upstream: Response;

    try {
      upstream = await fetch(`${anthropic.baseUrl}/v1/messages/batches`, {
        method: "POST",
        headers: anthropicHeaders(anthropic.apiKey),
        body: JSON.stringify(upstreamBatch),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return fail(c, 502, "ai_unreachable");
    }

    const text = await readCappedText(upstream, MAX_BATCH_RESPONSE_BYTES);

    if (text === null) {
      return fail(c, 502, "ai_response_too_large");
    }

    return new Response(text, {
      status: upstream.status,
      headers: {
        "content-type":
          upstream.headers.get("content-type") ?? "application/json",
      },
    });
  });

  app.get("/v1/ai/batches/:id", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = aiRateLimit(context, `ai:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const anthropic = anthropicConfig(context.env);

    if (anthropic === null) {
      return fail(c, 503, "ai_unavailable");
    }

    const id = c.req.param("id");

    // Anthropic batch ids are unguessable and only ever returned to the authenticated engine that created them.
    // Binding an id to its account needs a table outside §14.2, so P5 relies on the id's entropy plus the rate
    // limit; a later package may add an ownership record if the API grows a list.
    const purpose = AiPurposeSchema.safeParse(
      c.req.query("purpose") ?? "prep_score",
    );

    if (id === "" || id.length > 256 || !purpose.success) {
      return fail(c, 400, "invalid_request");
    }

    let statusResponse: Response;

    try {
      statusResponse = await fetch(
        `${anthropic.baseUrl}/v1/messages/batches/${encodeURIComponent(id)}`,
        {
          headers: anthropicHeaders(anthropic.apiKey),
          signal: AbortSignal.timeout(30_000),
        },
      );
    } catch {
      return fail(c, 502, "ai_unreachable");
    }

    const statusText = await readCappedText(
      statusResponse,
      MAX_MESSAGE_RESPONSE_BYTES,
    );

    if (statusText === null || !statusResponse.ok) {
      return new Response(statusText ?? "", {
        status: statusResponse.status,
        headers: { "content-type": "application/json" },
      });
    }

    let status: z.infer<typeof batchStatusSchema>;

    try {
      const parsed = batchStatusSchema.safeParse(JSON.parse(statusText));

      if (!parsed.success) {
        return fail(c, 502, "ai_invalid_response");
      }

      status = parsed.data;
    } catch {
      return fail(c, 502, "ai_invalid_response");
    }

    if (
      status.processing_status !== "ended" ||
      status.results_url === null ||
      status.results_url === undefined
    ) {
      return new Response(statusText, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (!resultsUrlAllowed(status.results_url, anthropic.baseUrl)) {
      return fail(c, 502, "ai_invalid_response");
    }

    let resultsResponse: Response;

    try {
      resultsResponse = await fetch(status.results_url, {
        headers: anthropicHeaders(anthropic.apiKey),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return fail(c, 502, "ai_unreachable");
    }

    const resultsText = await readCappedText(
      resultsResponse,
      MAX_BATCH_RESPONSE_BYTES,
    );

    if (resultsText === null) {
      return fail(c, 502, "ai_response_too_large");
    }

    if (resultsResponse.ok) {
      const now = context.now();

      for (const line of resultsText.split("\n")) {
        if (line.trim() === "") {
          continue;
        }

        try {
          const parsedLine = parseJsonPayload(line);

          const usage =
            parsedLine === null ? null : usageFromBatchResult(parsedLine);

          if (usage !== null) {
            recordUsage(context.db, {
              userId: account.user.id,
              purpose: purpose.data,
              usage,
              nowMs: now,
            });
          }
        } catch {
          // A malformed result line is skipped; it is never echoed into an error or a log.
        }
      }
    }

    return new Response(resultsText, {
      status: resultsResponse.status,
      headers: {
        "content-type":
          resultsResponse.headers.get("content-type") ?? "application/x-ndjson",
      },
    });
  });

  app.all("/v1/ai/*", (c) => fail(c, 404, "not_found"));

  return app;
}
