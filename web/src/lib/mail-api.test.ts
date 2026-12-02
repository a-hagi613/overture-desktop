// desktop: unit tests for the desktop-only mailbox adapter (`docs/SPEC.md` §12, §15).

import { describe, expect, test } from "bun:test";

import {
  deleteMailAccount,
  fetchMailAccount,
  saveMailAccount,
  testMailConnection,
} from "./mail-api.ts";
import { createEngineClient } from "./engine-client.ts";

const connected = {
  configured: true,
  host: "imap.example.test",
  user: "person@example.test",
} as const;

const refused = {
  ok: false,
  reason:
    "That address or app password was not accepted. Use an app password, not your normal password.",
} as const;

interface Call {
  url: string;
  init: RequestInit;
}

type JsonFixture =
  | boolean
  | number
  | string
  | null
  | readonly JsonFixture[]
  | { readonly [key: string]: JsonFixture };

/**
 * Builds an engine client whose transport records calls and never touches the network.
 * @param respond The answer for each request.
 * @returns The client and the calls it received.
 */
function testClient(respond: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = [];

  const client = createEngineClient({
    baseUrl: "http://engine.test",
    fetch: async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = input instanceof Request ? input.url : input.toString();
      const requestInit = init ?? {};

      calls.push({ init: requestInit, url });

      return await Promise.resolve(respond(url, requestInit));
    },
    token: "tok_test",
  });

  return { calls, client };
}

/**
 * Answers every mailbox call with one fixture.
 * @param body The JSON body to send.
 * @returns The responder.
 */
function responder(body: JsonFixture) {
  return () => Response.json(body);
}

describe("mail-api: the desktop mailbox adapter", () => {
  test("reads the saved connection without the app password", async () => {
    const { calls, client } = testClient(responder(connected));

    const view = await fetchMailAccount(client);

    expect(view).toEqual(connected);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/mail-account");
    expect(calls[0]?.init.method).toBe("GET");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer tok_test",
    );
    expect(JSON.stringify(view)).not.toContain("appPassword");
  });

  test("saves the host, address and 16-character app password", async () => {
    const { calls, client } = testClient(responder(connected));

    const view = await saveMailAccount(
      {
        appPassword: "abcd-efgh-ijkl-m",
        host: "imap.example.test:1993",
        user: "person@example.test",
      },
      client,
    );

    expect(view).toEqual(connected);
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/mail-account");
    expect(calls[0]?.init.method).toBe("PUT");
    expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe(
      "application/json",
    );

    const body = calls[0]?.init.body;

    expect(body).toBe(
      JSON.stringify({
        host: "imap.example.test:1993",
        user: "person@example.test",
        appPassword: "abcd-efgh-ijkl-m",
      }),
    );
  });

  test("disconnects the mailbox and takes the cleared view", async () => {
    const { calls, client } = testClient(
      responder({ configured: false, host: null, user: null }),
    );

    const view = await deleteMailAccount(client);

    expect(view).toEqual({ configured: false, host: null, user: null });
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/mail-account");
    expect(calls[0]?.init.method).toBe("DELETE");
  });

  test("runs the engine's check and keeps its sentence untouched", async () => {
    const { calls, client } = testClient(responder(refused));

    const answer = await testMailConnection(client);

    expect(answer).toEqual(refused);
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/mail-account/test");
    expect(calls[0]?.init.method).toBe("POST");
  });

  test("refuses an answer outside the shared contract", async () => {
    const { client } = testClient(responder({ configured: "yes" }));
    let message = "";

    try {
      await fetchMailAccount(client);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }

    expect(message).toBe(
      "GET /api/v1/mail-account answered outside its contract",
    );
  });
});
