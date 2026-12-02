import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
  createEngineClient,
  EngineApiError,
} from "../../web/src/lib/engine-client.ts";

const HealthSchema = z.object({ ok: z.boolean() });

type Responder = (url: string, init: RequestInit) => Response;

interface RecordedCall {
  url: string;
  init: RequestInit;
}

/**
 * Builds a fetch stand-in that records each call and answers with `respond`.
 * @param respond Produces the response for each call.
 * @returns The fetch stand-in and the list of calls it received.
 */
function recordingFetch(respond: Responder) {
  const calls: RecordedCall[] = [];

  const fetchStub = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    const requestInit = init ?? {};

    calls.push({ url, init: requestInit });

    const response = await Promise.resolve(respond(url, requestInit));

    return response;
  };

  return { calls, fetch: fetchStub };
}

/**
 * Waits for a promise and returns the error it rejected with, or null when it resolved.
 * @param promise The promise to wait for.
 * @returns The rejection as an Error, or null.
 */
async function failureOf(promise: Promise<unknown>): Promise<Error | null> {
  try {
    await promise;

    return null;
  } catch (error) {
    return error instanceof Error
      ? error
      : new Error("rejected with a non-Error value");
  }
}

/**
 * @param body The JSON body of the response.
 * @param status The HTTP status.
 * @returns A JSON response.
 */
function jsonResponse(
  body: Record<string, boolean | string>,
  status = 200,
): Response {
  return Response.json(body, { status });
}

describe("engine client: every call is bearer-authenticated and schema-checked (SPEC §15)", () => {
  test("sends the bearer token and parses the response with the given schema", async () => {
    const transport = recordingFetch(() => jsonResponse({ ok: true }));

    const client = createEngineClient({
      baseUrl: "http://127.0.0.1:4777",
      token: "tok_test",
      fetch: transport.fetch,
    });

    const health = await client.request("GET", "/api/v1/health", HealthSchema);

    expect(health).toEqual({ ok: true });
    expect(transport.calls[0]?.url).toBe("http://127.0.0.1:4777/api/v1/health");

    const headers = new Headers(transport.calls[0]?.init.headers);

    expect(headers.get("authorization")).toBe("Bearer tok_test");
  });

  test("sends a JSON body for writes", async () => {
    const transport = recordingFetch(() => jsonResponse({ ok: true }));

    const client = createEngineClient({
      baseUrl: "http://127.0.0.1:4777",
      token: "tok_test",
      fetch: transport.fetch,
    });

    await client.request("PUT", "/api/v1/settings", HealthSchema, {
      body: { keepAwake: true },
    });

    expect(transport.calls[0]?.init.method).toBe("PUT");
    expect(transport.calls[0]?.init.body).toBe(
      JSON.stringify({ keepAwake: true }),
    );
  });

  test("a non-2xx answer becomes a typed error that keeps the status", async () => {
    const transport = recordingFetch(() =>
      jsonResponse({ error: "locked" }, 423),
    );

    const client = createEngineClient({
      baseUrl: "http://127.0.0.1:4777",
      token: "tok_test",
      fetch: transport.fetch,
    });

    const failure = await failureOf(
      client.request("GET", "/api/v1/health", HealthSchema),
    );

    expect(failure).toBeInstanceOf(EngineApiError);
    expect(failure).toMatchObject({ status: 423, reason: "http" });
  });

  test("keeps the engine's error code so a screen can explain the failure", async () => {
    const transport = recordingFetch(() =>
      Response.json(
        {
          error: {
            code: "resume_unreadable",
            message: "the PDF has no text layer",
          },
        },
        { status: 400 },
      ),
    );

    const client = createEngineClient({
      baseUrl: "http://127.0.0.1:4777",
      token: "tok_test",
      fetch: transport.fetch,
    });

    const failure = await failureOf(
      client.request("POST", "/api/v1/resume", HealthSchema, {
        body: { pdfBase64: "fixture" },
      }),
    );

    expect(failure).toBeInstanceOf(EngineApiError);
    expect(failure).toMatchObject({
      code: "resume_unreadable",
      reason: "http",
      status: 400,
    });
  });

  test("an answer that breaks the contract is refused, never passed through", async () => {
    const transport = recordingFetch(() => jsonResponse({ ok: "yes" }));

    const client = createEngineClient({
      baseUrl: "http://127.0.0.1:4777",
      token: "tok_test",
      fetch: transport.fetch,
    });

    const failure = await failureOf(
      client.request("GET", "/api/v1/health", HealthSchema),
    );

    expect(failure).toBeInstanceOf(EngineApiError);
  });
});
