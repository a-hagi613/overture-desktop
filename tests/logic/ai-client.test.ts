import { describe, expect, test } from "bun:test";

import { z } from "zod";

import {
  AiBudgetExhaustedError,
  AiReplyRejectedError,
  AiUnavailableError,
  askJson,
  createAiClient,
  extractJsonArray,
  extractJsonObject,
} from "@overture/engine/ai/client";
import {
  aiClientFromConfig,
  aiConfigFromEnvironment,
  AI_DIRECT_KEY_ENV,
  AI_DIRECT_SWITCH_ENV,
} from "@overture/engine/ai/config";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

// The text of a request body, whatever `BodyInit` variant the client chose.
function bodyText(body: BodyInit | null | undefined): string {
  if (body === undefined || body === null) {
    return "";
  }

  if (body instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(body));
  }

  if (ArrayBuffer.isView(body)) {
    return new TextDecoder().decode(body);
  }

  if (body instanceof URLSearchParams) {
    return body.toString();
  }

  if (body instanceof ReadableStream || body instanceof Blob) {
    return "";
  }

  if (body instanceof FormData) {
    return "";
  }

  return body;
}

// Resolves with the error a call threw, so each failure is asserted once and named.
async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }

    return new Error("a non-error value was thrown");
  }

  throw new Error("the call was expected to fail and did not");
}

function messageBody(text: string, tokensIn = 12, tokensOut = 7) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text }],
    usage: { input_tokens: tokensIn, output_tokens: tokensOut },
  };
}

function recorder(reply: (call: Call) => Response) {
  const calls: Call[] = [];

  const send = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const headers: Record<string, string> = {};

    for (const [key, value] of new Headers(init?.headers)) {
      headers[key.toLowerCase()] = value;
    }

    const call = {
      url,
      method: init?.method ?? "GET",
      headers,
      body: bodyText(init?.body),
    };

    calls.push(call);

    return await Promise.resolve(reply(call));
  };

  return { calls, send };
}

function serverClient(
  reply: (call: Call) => Response,
  token: () => string | null = () => "device-token",
) {
  const recorded = recorder(reply);

  const client = createAiClient({
    send: recorded.send,
    serverUrl: "https://app.example.test",
    deviceToken: token,
    direct: null,
  });

  return { calls: recorded.calls, client };
}

describe("§11.3 AI client: server pass-through", () => {
  test("reads the device token per call, so a sign-in takes effect without a restart", async () => {
    let token: string | null = null;

    const { calls, client } = serverClient(
      () => Response.json(messageBody("hello")),
      () => token,
    );

    let failure: unknown;

    try {
      await client.message({
        purpose: "interactive",
        maxTokens: 500,
        user: "hi",
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(0);

    token = "device-token-after-sign-in";

    await client.message({
      purpose: "interactive",
      maxTokens: 500,
      user: "hi",
    });

    expect(calls[0]?.headers["authorization"]).toBe(
      "Bearer device-token-after-sign-in",
    );
  });

  test("posts a message to the Worker with the device bearer token", async () => {
    const { calls, client } = serverClient(() =>
      Response.json(messageBody("hello")),
    );

    const reply = await client.message({
      purpose: "interactive",
      maxTokens: 500,
      system: "system text",
      user: "user text",
    });

    expect(reply).toEqual({
      text: "hello",
      tokensIn: 12,
      tokensOut: 7,
      model: "claude-haiku-5-5",
    });
    expect(calls[0]?.url).toBe("https://app.example.test/v1/ai/messages");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers["authorization"]).toBe("Bearer device-token");

    const body = z
      .object({
        purpose: z.literal("interactive"),
        model: z.literal("claude-haiku-5-5"),
        maxTokens: z.number(),
        system: z.string(),
        messages: z.array(z.object({ role: z.string(), content: z.string() })),
      })
      .parse(JSON.parse(calls[0]?.body ?? "{}"));

    expect(body.messages).toEqual([{ role: "user", content: "user text" }]);
  });

  test("a 429 pauses AI work and refuses the next call without a request", async () => {
    const { calls, client } = serverClient(() =>
      Response.json({ error: "over_budget" }, { status: 429 }),
    );

    const first = await failureOf(
      client.message({ purpose: "prep_writing", maxTokens: 500, user: "x" }),
    );

    expect(first).toBeInstanceOf(AiBudgetExhaustedError);

    expect(client.pauseState()).toEqual({ paused: true, reason: "budget" });

    const second = await failureOf(
      client.message({ purpose: "prep_score", maxTokens: 500, user: "x" }),
    );

    expect(second).toBeInstanceOf(AiBudgetExhaustedError);

    expect(calls.length).toBe(1);
  });

  test("resume() lets a paused client try again", async () => {
    let status = 429;

    const { calls, client } = serverClient(() =>
      status === 429
        ? Response.json({ error: "over_budget" }, { status: 429 })
        : Response.json(messageBody("back")),
    );

    const paused = await failureOf(
      client.message({ purpose: "prep_writing", maxTokens: 10, user: "x" }),
    );

    expect(paused).toBeInstanceOf(AiBudgetExhaustedError);

    status = 200;
    client.resume();

    const reply = await client.message({
      purpose: "prep_writing",
      maxTokens: 10,
      user: "x",
    });

    expect(reply.text).toBe("back");
    expect(calls.length).toBe(2);
  });

  test("a network failure or 5xx is unavailable, and never a guessed answer", async () => {
    const down = createAiClient({
      send: async () => {
        await Promise.resolve();

        throw new Error("connection refused");
      },
      serverUrl: "https://app.example.test",
      deviceToken: () => "device-token",
      direct: null,
    });

    const offline = await failureOf(
      down.message({ purpose: "prep_question", maxTokens: 10, user: "x" }),
    );

    expect(offline).toBeInstanceOf(AiUnavailableError);

    const broken = serverClient(() =>
      Response.json({ error: "oops" }, { status: 502 }),
    );

    const serverError = await failureOf(
      broken.client.message({
        purpose: "prep_question",
        maxTokens: 10,
        user: "x",
      }),
    );

    expect(serverError).toBeInstanceOf(AiUnavailableError);

    expect(broken.client.pauseState()).toEqual({
      paused: false,
      reason: null,
    });
  });

  test("a missing device token is unavailable, not an anonymous request", async () => {
    const anonymous = createAiClient({
      send: async () => {
        await Promise.resolve();

        throw new Error("must not send");
      },
      serverUrl: "https://app.example.test",
      deviceToken: () => null,
      direct: null,
    });

    const signedOut = await failureOf(
      anonymous.message({ purpose: "prep_score", maxTokens: 10, user: "x" }),
    );

    expect(signedOut).toBeInstanceOf(AiUnavailableError);
  });
});

describe("§11.3 AI client: batches", () => {
  test("submits one batch and reads the results by custom id", async () => {
    const { calls, client } = serverClient((call) => {
      if (call.url.endsWith("/v1/ai/batches")) {
        return Response.json({
          id: "batch_1",
          processing_status: "in_progress",
        });
      }

      return Response.json({
        id: "batch_1",
        processing_status: "ended",
        results: [
          {
            custom_id: "question-0",
            result: {
              type: "succeeded",
              message: messageBody('{"kind":"fact"}'),
            },
          },
          {
            custom_id: "question-1",
            result: {
              type: "errored",
              error: { type: "invalid_request_error" },
            },
          },
        ],
      });
    });

    const submitted = await client.batch([
      {
        customId: "question-0",
        purpose: "prep_question",
        maxTokens: 300,
        user: "one",
      },
      {
        customId: "question-1",
        purpose: "prep_question",
        maxTokens: 300,
        user: "two",
      },
    ]);

    expect(submitted).toEqual({ id: "batch_1", status: "in_progress" });
    expect(calls[0]?.url).toBe("https://app.example.test/v1/ai/batches");

    const body = z
      .object({
        requests: z.array(
          z.object({
            custom_id: z.string(),
            purpose: z.string(),
            params: z.object({
              model: z.string(),
              max_tokens: z.number(),
              messages: z.array(z.object({ content: z.string() })),
            }),
          }),
        ),
      })
      .parse(JSON.parse(calls[0]?.body ?? "{}"));

    expect(body.requests.map((request) => request.custom_id)).toEqual([
      "question-0",
      "question-1",
    ]);
    expect(body.requests[0]?.purpose).toBe("prep_question");

    const results = await client.batchResults("batch_1");

    expect(calls[1]?.url).toBe(
      "https://app.example.test/v1/ai/batches/batch_1",
    );
    expect(results).toEqual([
      { customId: "question-0", ok: true, text: '{"kind":"fact"}' },
      { customId: "question-1", ok: false, text: null },
    ]);
  });

  test("an empty batch submits nothing", async () => {
    const { calls, client } = serverClient(() => Response.json({}));

    expect(await client.batch([])).toEqual({ id: null, status: "ended" });
    expect(calls).toEqual([]);
  });
});

describe("§8 structured replies: JSON only, never a guess", () => {
  const schema = z.object({ kind: z.enum(["fact", "unknown"]) });

  test("parses a JSON reply, with or without a code fence", async () => {
    const { client } = serverClient(() =>
      Response.json(messageBody('```json\n{"kind":"fact"}\n```')),
    );

    const value = await askJson(client, {
      purpose: "prep_question",
      maxTokens: 100,
      user: "x",
      schema,
    });

    expect(value).toEqual({ kind: "fact" });
    expect(extractJsonObject('prefix {"a":1} suffix')).toBe('{"a":1}');
    expect(extractJsonObject("no json here")).toBeNull();
    expect(extractJsonArray('prefix [{"a":1},{"b":2}] suffix')).toBe(
      '[{"a":1},{"b":2}]',
    );
    expect(extractJsonArray("no json here")).toBeNull();
  });

  test("retries once when the reply fails the schema", async () => {
    let attempt = 0;

    const { client } = serverClient(() => {
      attempt += 1;

      return Response.json(
        messageBody(attempt === 1 ? '{"kind":"nope"}' : '{"kind":"fact"}'),
      );
    });

    const value = await askJson(client, {
      purpose: "prep_question",
      maxTokens: 100,
      user: "x",
      schema,
    });

    expect(value).toEqual({ kind: "fact" });
    expect(attempt).toBe(2);
  });

  test("two failed replies are rejected, never coerced", async () => {
    const { client } = serverClient(() =>
      Response.json(messageBody("I think this is a fact.")),
    );

    const rejected = await failureOf(
      askJson(client, {
        purpose: "prep_question",
        maxTokens: 100,
        user: "x",
        schema,
      }),
    );

    expect(rejected).toBeInstanceOf(AiReplyRejectedError);
  });

  test("a paused client never asks, so a question stays unanswered", async () => {
    const { client } = serverClient(() =>
      Response.json({ error: "over_budget" }, { status: 429 }),
    );

    const paused = await failureOf(
      askJson(client, {
        purpose: "prep_question",
        maxTokens: 100,
        user: "x",
        schema,
      }),
    );

    expect(paused).toBeInstanceOf(AiBudgetExhaustedError);
  });
});

describe("§11.3 direct Anthropic fallback is opt-in", () => {
  test("needs both the key and the explicit switch, never in a production build", () => {
    expect(aiConfigFromEnvironment({ [AI_DIRECT_KEY_ENV]: "sk-test" })).toEqual(
      { kind: "server" },
    );

    expect(aiConfigFromEnvironment({ [AI_DIRECT_SWITCH_ENV]: "1" })).toEqual({
      kind: "server",
    });

    expect(
      aiConfigFromEnvironment({
        [AI_DIRECT_KEY_ENV]: "sk-test",
        [AI_DIRECT_SWITCH_ENV]: "1",
        NODE_ENV: "production",
      }),
    ).toEqual({ kind: "server" });

    expect(
      aiConfigFromEnvironment({
        [AI_DIRECT_KEY_ENV]: "sk-test",
        [AI_DIRECT_SWITCH_ENV]: "1",
        NODE_ENV: "development",
      }),
    ).toEqual({ kind: "direct", apiKey: "sk-test" });
  });

  test("a direct client calls Anthropic itself, never the Worker", async () => {
    const { calls, send } = recorder(() =>
      Response.json(messageBody("direct")),
    );

    const client = createAiClient({
      send,
      serverUrl: "https://app.example.test",
      deviceToken: () => "device-token",
      direct: { apiKey: "sk-test" },
    });

    const reply = await client.message({
      purpose: "interactive",
      maxTokens: 10,
      user: "x",
    });

    expect(reply.text).toBe("direct");
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]?.headers["x-api-key"]).toBe("sk-test");
    expect(calls[0]?.headers["anthropic-version"]).toBe("2023-06-01");
    expect(calls[0]?.headers["authorization"]).toBeUndefined();

    const body = z
      .object({ model: z.string(), max_tokens: z.number() })
      .parse(JSON.parse(calls[0]?.body ?? "{}"));

    expect(body.model).toBe("claude-haiku-5-5");
  });

  test("the configured client follows the environment exactly", async () => {
    const { calls, send } = recorder(() => Response.json(messageBody("ok")));

    const client = aiClientFromConfig({
      config: aiConfigFromEnvironment({}),
      send,
      serverUrl: "https://app.example.test",
      deviceToken: () => "device-token",
    });

    await client.message({ purpose: "prep_score", maxTokens: 10, user: "x" });

    expect(calls[0]?.url).toBe("https://app.example.test/v1/ai/messages");

    const direct = recorder(() => Response.json(messageBody("ok")));

    const directClient = aiClientFromConfig({
      config: { kind: "direct", apiKey: "sk-test" },
      send: direct.send,
      serverUrl: "https://app.example.test",
      deviceToken: () => "device-token",
    });

    await directClient.message({
      purpose: "prep_score",
      maxTokens: 10,
      user: "x",
    });

    expect(direct.calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
  });
});
