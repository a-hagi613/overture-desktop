import { describe, expect, test } from "bun:test";

import {
  fetchDeletionState,
  requestDeletion,
  sendReauthLink,
} from "./account-api.ts";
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

describe("account-api: deletion state comes from the engine, unsupported actions refuse", () => {
  test("reads the signed-in email from /api/v1/me and never claims a reauthentication", async () => {
    const calls: string[] = [];

    const client = createEngineClient({
      baseUrl: "http://engine.test",
      fetch: async (input: RequestInfo | URL): Promise<Response> => {
        calls.push(input instanceof Request ? input.url : input.toString());

        return await Promise.resolve(Response.json(meBody));
      },
      token: "tok_test",
    });

    const state = await fetchDeletionState(client);

    expect(state).toEqual({
      email: "jamie@example.test",
      reauthenticated: false,
    });
    expect(calls).toEqual(["http://engine.test/api/v1/me"]);
  });

  test("sendReauthLink answers a non-ok refusal with a readable reason", async () => {
    const response = await sendReauthLink();

    expect(response.ok).toBe(false);
    expect(response.status).toBe(501);
    expect(await response.text()).toContain("reauthentication");
  });

  test("requestDeletion answers a non-ok refusal instead of erasing anything", async () => {
    const response = await requestDeletion();

    expect(response.ok).toBe(false);
    expect(response.status).toBe(501);
    expect(await response.text()).toContain("Erasing");
  });
});
