import { describe, expect, test } from "bun:test";

import { authClient } from "./auth-client.ts";
import { createEngineClient } from "./engine-client.ts";

const meBody = {
  aiBudgetLeftMicros: 0,
  limits: {
    applications: 3,
    dailyCap: 10,
    dailyLimitEditable: true,
    periodDays: null,
  },
  plan: "trial",
  usedPeriod: 0,
  usedToday: 0,
  user: { email: "jamie@example.test", id: "usr_1", name: "Jamie Doe" },
} as const;

interface Call {
  url: string;
  init: RequestInit;
}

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

describe("auth-client: the copied calls talk to the engine's desktop sign-in", () => {
  test("getSession returns the engine's signed-in account", async () => {
    const { client } = testClient(() => Response.json(meBody));

    const result = await authClient.getSession(client);

    expect(result.error).toBeNull();
    expect(result.data).toEqual({
      user: { email: "jamie@example.test", name: "Jamie Doe" },
    });
  });

  test("getSession treats a 401 as signed out, not as a failure", async () => {
    const { client } = testClient(() =>
      Response.json({ error: { code: "signed_out" } }, { status: 401 }),
    );

    const result = await authClient.getSession(client);

    expect(result).toEqual({ data: null, error: null });
  });

  test("getSession reports a real failure with a status and code", async () => {
    const { client } = testClient(() =>
      Response.json({ error: { code: "server_unreachable" } }, { status: 503 }),
    );

    const result = await authClient.getSession(client);

    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("session_unavailable");
    expect(result.error?.status).toBe(503);
  });

  test("signOut asks the engine to forget the device token", async () => {
    const { calls, client } = testClient(() => Response.json({ ok: true }));

    const result = await authClient.signOut(client);

    expect(result.error).toBeNull();
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/auth/sign-out");
    expect(calls[0]?.init.method).toBe("POST");
  });

  test("revokeOtherSessions refuses instead of claiming other computers were signed out", async () => {
    const result = await authClient.revokeOtherSessions();

    expect(result.error?.code).toBe("sessions_unavailable");
  });

  test("signIn.social google starts the engine's browser sign-in", async () => {
    const { calls, client } = testClient(() =>
      Response.json({
        ok: true,
        url: "https://overture.test/desktop/sign-in?state=x",
      }),
    );

    const result = await authClient.signIn.social(
      { provider: "google" },
      client,
    );

    expect(result.error).toBeNull();
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/auth/sign-in");
    expect(calls[0]?.init.method).toBe("POST");
  });

  test("signIn.social linkedin refuses because the desktop offers Google only", async () => {
    const result = await authClient.signIn.social({ provider: "linkedin" });

    expect(result.error?.code).toBe("provider_unavailable");
  });

  test("signIn.magicLink refuses instead of claiming an email was sent", async () => {
    const result = await authClient.signIn.magicLink({
      email: "jamie@example.test",
    });

    expect(result.error?.code).toBe("magic_link_unavailable");
  });
});
