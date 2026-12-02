/**
 * The engine's only door to a language model (`docs/SPEC.md` §11.3).
 *
 * Every request goes through the Overture server's pass-through with the device bearer token, so the owner pays
 * for a plan's AI budget and the server records usage counts without ever storing a prompt or a reply. A local
 * development machine may call Anthropic directly, but only when both an explicit switch and a key are set and
 * the build is not production (`./config.ts`).
 *
 * A `429` means the month's budget is spent: the client pauses and every later call fails with
 * `AiBudgetExhaustedError` until `resume()`. The engine also enforces its own local testing cap before every call
 * (issue #65), with the same pause and error, so a near-empty Anthropic account cannot be drained by a run.
 * Nothing here ever falls back to a guess; the caller leaves the question blank instead.
 */

import { z } from "zod";

import { AI_MODEL } from "@overture/shared/server-api";
import type { AiMessagesRequest } from "@overture/shared/server-api";

import { estimateBatchMicros, estimateCallMicros } from "./cost.ts";
import type { AiCallBudget } from "./ledger.ts";

/** How the engine sends HTTP: the global `fetch` in production, a recorder in tests. */
export type AiSend = (input: string, init: RequestInit) => Promise<Response>;

/** Direct Anthropic access for a development machine (`§11.3`). Never present in a build. */
export interface DirectAnthropic {
  apiKey: string;
}

export interface AiClientOptions {
  send: AiSend;
  /** The server's public origin, such as `https://app.example.test`. */
  serverUrl: string;
  /** Reads the device token from `§11.1`; null before sign-in. Read per call, so a sign-in takes effect at once. */
  deviceToken: () => string | null;
  direct: DirectAnthropic | null;
  /** The local testing cap; when absent, calls are only limited by the server's monthly budget. */
  budget?: AiCallBudget;
}

/** What one AI call is for, as the shared contract names it (`§11.3`). */
export type AiPurpose = AiMessagesRequest["purpose"];

/** One message call: the purpose the server bills, a word budget and the two text blocks. */
export interface AiCallRequest {
  purpose: AiPurpose;
  maxTokens: number;
  system?: string;
  user: string;
}

/** One member of a batch call. `customId` returns with its result so callers can match them up. */
export interface AiBatchRequest extends AiCallRequest {
  customId: string;
}

/** A successful reply: the text, its token counts and the model that wrote it. */
export interface AiCallResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
}

/** A submitted batch, or `{id: null}` when there was nothing to send. */
export interface AiBatchSubmission {
  id: string | null;
  status: string;
}

/** One batch member's result: `ok` false for an errored or expired member, never a partial answer. */
export interface AiBatchResult {
  customId: string;
  ok: boolean;
  text: string | null;
}

export type AiPauseReason = "budget" | "testing_cap";

/** Whether AI work is paused, and why. */
export interface AiPauseState {
  paused: boolean;
  reason: AiPauseReason | null;
}

export type AiErrorKind = "budget" | "unavailable" | "rejected";

/** Every failure the AI client raises, so a caller can pause preparation without catching everything. */
export class AiError extends Error {
  readonly kind: AiErrorKind;

  constructor(kind: AiErrorKind, message: string) {
    super(message);
    this.name = "AiError";
    this.kind = kind;
  }
}

/** The month's AI budget is spent (`§11.3`): AI work pauses, and no answer is guessed. */
export class AiBudgetExhaustedError extends AiError {
  constructor(message = "the AI budget is spent") {
    super("budget", message);
    this.name = "AiBudgetExhaustedError";
  }
}

/** The model cannot be reached right now: offline, signed out, or a failed request. */
export class AiUnavailableError extends AiError {
  constructor(message: string) {
    super("unavailable", message);
    this.name = "AiUnavailableError";
  }
}

/** The model replied twice without a value that matches the schema, so the call is abandoned. */
export class AiReplyRejectedError extends AiError {
  constructor(message: string) {
    super("rejected", message);
    this.name = "AiReplyRejectedError";
  }
}

/**
 * What the engine's AI client offers the rest of the engine.
 *
 * Two paths, for two kinds of work. `message` is the **immediate** path: a person is waiting for the result, so it
 * answers in the same run (scoring a card they are about to review, mapping a question while prep holds the card).
 * `batch`/`batchResults` are the **deferred** path: background work nobody is waiting for, such as rescoring the
 * queue after a preference change or prepping a family that has not shipped yet. A batch answers hours later, so it
 * is never used for anything the review screen shows now.
 */
export interface AiClient {
  message: (request: AiCallRequest) => Promise<AiCallResult>;
  batch: (requests: readonly AiBatchRequest[]) => Promise<AiBatchSubmission>;
  batchResults: (batchId: string) => Promise<AiBatchResult[]>;
  pauseState: () => AiPauseState;
  resume: () => void;
}

/** Anthropic's own message body shape; the direct development path sends exactly this. */
interface AnthropicMessageBody {
  model: string;
  max_tokens: number;
  messages: { role: "user"; content: string }[];
  system?: string;
}

/** The batch create body the Worker forwards to Anthropic. */
interface BatchSubmissionBody {
  requests: {
    custom_id: string;
    purpose: AiPurpose;
    params: AnthropicMessageBody;
  }[];
}

const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

const messageReplySchema = z.object({
  model: z.string().min(1),
  content: z.array(
    z.object({ type: z.string(), text: z.string().optional() }).loose(),
  ),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative(),
      output_tokens: z.number().int().nonnegative(),
    })
    .optional(),
});

const batchSubmissionSchema = z.object({
  id: z.string().min(1),
  processing_status: z.string().min(1).optional(),
});

const batchResultsSchema = z.object({
  results: z.array(
    z.object({
      custom_id: z.string().min(1),
      result: z.object({
        type: z.string(),
        message: messageReplySchema.optional(),
      }),
    }),
  ),
});

function textOf(reply: z.output<typeof messageReplySchema>): string {
  const parts: string[] = [];

  for (const block of reply.content) {
    if (block.type === "text" && block.text !== undefined) {
      parts.push(block.text);
    }
  }

  return parts.join("").trim();
}

function parseReply<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Copies the JSON object out of a reply that may wrap it in prose or a code fence.
 * @param text The reply's text block.
 * @returns The JSON text, or null when the reply holds no object.
 */
export function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  return start === -1 || end <= start ? null : text.slice(start, end + 1);
}

/**
 * Copies the JSON array out of a reply that may wrap it in prose or a code fence.
 * @param text The reply's text block.
 * @returns The JSON text, or null when the reply holds no array.
 */
export function extractJsonArray(text: string): string | null {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");

  return start === -1 || end <= start ? null : text.slice(start, end + 1);
}

interface ParsedMessage {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
}

function readMessageReply(
  body: z.output<typeof messageReplySchema>,
): ParsedMessage | null {
  const text = textOf(body);

  if (text === "") {
    return null;
  }

  return {
    text,
    tokensIn: body.usage?.input_tokens ?? 0,
    tokensOut: body.usage?.output_tokens ?? 0,
    model: body.model,
  };
}

function anthropicBody(request: AiCallRequest): AnthropicMessageBody {
  const body: AnthropicMessageBody = {
    model: AI_MODEL,
    max_tokens: request.maxTokens,
    messages: [{ role: "user", content: request.user }],
  };

  if (request.system !== undefined) {
    body.system = request.system;
  }

  return body;
}

/**
 * The exact `AiMessagesRequestSchema` body (`§15`), so the Worker parses it without extensions.
 * @param request The call whose purpose, budget and text the Worker receives.
 * @returns The request body in the shared server contract.
 */
function serverBody(request: AiCallRequest): AiMessagesRequest {
  const body: AiMessagesRequest = {
    purpose: request.purpose,
    model: AI_MODEL,
    maxTokens: request.maxTokens,
    messages: [{ role: "user", content: request.user }],
  };

  if (request.system !== undefined) {
    return { ...body, system: request.system };
  }

  return body;
}

/**
 * Builds the AI client. The caller supplies the transport so the engine never reaches the network by
 * surprise and tests never need module mocking.
 * @param options The transport, server origin, device token and optional direct key.
 * @returns The client the prep pipeline uses.
 */
export function createAiClient(options: AiClientOptions): AiClient {
  const { send, serverUrl, deviceToken, direct, budget } = options;

  let pause: AiPauseReason | null = null;

  function refuseIfPaused(): void {
    if (pause !== null) {
      throw new AiBudgetExhaustedError();
    }
  }

  function takeBudget(calls: number, estimateMicros: number): void {
    if (budget === undefined || budget.take(calls, estimateMicros)) {
      return;
    }

    pause = "testing_cap";

    throw new AiBudgetExhaustedError("the local AI testing cap is reached");
  }

  function authInit(): RequestInit {
    if (direct !== null) {
      return {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": direct.apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
      };
    }

    const token = deviceToken();

    if (token === null) {
      throw new AiUnavailableError("sign in before using the AI features");
    }

    return {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
    };
  }

  function messageUrl(): string {
    return direct === null
      ? `${serverUrl.replace(/\/+$/u, "")}/v1/ai/messages`
      : ANTHROPIC_MESSAGES_URL;
  }

  function batchesUrl(): string {
    return `${serverUrl.replace(/\/+$/u, "")}/v1/ai/batches`;
  }

  async function post(
    url: string,
    payload: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await send(url, { ...init, body: payload });
    } catch {
      throw new AiUnavailableError("the AI request could not be sent");
    }
  }

  function guard(response: Response): void {
    if (response.status === 429) {
      pause = "budget";
      throw new AiBudgetExhaustedError();
    }

    if (!response.ok) {
      throw new AiUnavailableError(
        `the AI request failed with HTTP ${String(response.status)}`,
      );
    }
  }

  return {
    async message(request) {
      refuseIfPaused();

      const init = authInit();

      takeBudget(1, estimateCallMicros(request));

      const response = await post(
        messageUrl(),
        JSON.stringify(
          direct === null ? serverBody(request) : anthropicBody(request),
        ),
        init,
      );

      guard(response);

      const parsed = messageReplySchema.safeParse(await response.json());

      const reply = parsed.success ? readMessageReply(parsed.data) : null;

      if (reply === null) {
        throw new AiUnavailableError("the AI reply held no text");
      }

      return reply;
    },

    async batch(requests) {
      refuseIfPaused();

      if (requests.length === 0) {
        return { id: null, status: "ended" };
      }

      if (direct !== null) {
        throw new AiUnavailableError(
          "batches go through the server; a direct development key has no batch route",
        );
      }

      const batch: BatchSubmissionBody = {
        requests: requests.map((request) => ({
          custom_id: request.customId,
          purpose: request.purpose,
          params: anthropicBody(request),
        })),
      };

      const init = authInit();

      takeBudget(requests.length, estimateBatchMicros(requests));

      const response = await post(batchesUrl(), JSON.stringify(batch), init);

      guard(response);

      const parsed = batchSubmissionSchema.safeParse(await response.json());

      if (!parsed.success) {
        throw new AiUnavailableError("the AI batch reply named no batch");
      }

      return {
        id: parsed.data.id,
        status: parsed.data.processing_status ?? "in_progress",
      };
    },

    async batchResults(batchId) {
      refuseIfPaused();

      if (direct !== null) {
        throw new AiUnavailableError(
          "batches go through the server; a direct development key has no batch route",
        );
      }

      const url = `${batchesUrl()}/${encodeURIComponent(batchId)}`;

      let response: Response;

      try {
        response = await send(url, { ...authInit(), method: "GET" });
      } catch {
        throw new AiUnavailableError("the AI batch request could not be sent");
      }

      guard(response);

      const parsed = batchResultsSchema.safeParse(await response.json());

      if (!parsed.success) {
        throw new AiUnavailableError("the AI batch reply held no results");
      }

      return parsed.data.results.map((entry) => {
        const message =
          entry.result.type === "succeeded" &&
          entry.result.message !== undefined
            ? readMessageReply(entry.result.message)
            : null;

        return {
          customId: entry.custom_id,
          ok: message !== null,
          text: message === null ? null : message.text,
        } satisfies AiBatchResult;
      });
    },

    pauseState() {
      return { paused: pause !== null, reason: pause };
    },

    resume() {
      pause = null;
    },
  };
}

function readJson<T>(text: string, schema: z.ZodType<T>): T | null {
  const json = extractJsonObject(text);

  return json === null ? null : parseReply(schema, json);
}

/** One JSON request: the reply must parse and match the schema, or the call fails. */
export interface AiJsonRequest<T> {
  purpose: AiPurpose;
  maxTokens: number;
  system?: string;
  user: string;
  schema: z.ZodType<T>;
}

/**
 * Asks for one JSON value and validates it, retrying once with the same request.
 *
 * The retry exists because a model occasionally wraps valid JSON in prose; it does not exist to coax a wrong
 * answer into a right one. Two replies that fail the schema raise `AiReplyRejectedError`, and the caller leaves
 * the field unanswered.
 *
 * @param client The AI client.
 * @param request The prompt and the schema its reply must satisfy.
 * @returns The validated value.
 * @throws {AiReplyRejectedError} When two replies fail validation.
 */
export async function askJson<T>(
  client: AiClient,
  request: AiJsonRequest<T>,
): Promise<T> {
  const call: AiCallRequest = {
    purpose: request.purpose,
    maxTokens: request.maxTokens,
    user: request.user,
  };

  if (request.system !== undefined) {
    call.system = request.system;
  }

  const first = await client.message(call);
  const firstValue = readJson(first.text, request.schema);

  if (firstValue !== null) {
    return firstValue;
  }

  const second = await client.message(call);
  const secondValue = readJson(second.text, request.schema);

  if (secondValue !== null) {
    return secondValue;
  }

  throw new AiReplyRejectedError(
    "the AI reply was not JSON matching the requested schema",
  );
}
