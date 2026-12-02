import { describe, expect, test } from "bun:test";

import { createEngineClient } from "./engine-client.ts";
import {
  adminHostOf,
  adminPortalHref,
  fetchMe,
  handoffHref,
  isCrossOrigin,
  meFromEngine,
} from "./me-api.ts";

const meBody = {
  aiBudgetLeftMicros: 4_500_000,
  limits: {
    applications: 50,
    dailyCap: 10,
    dailyLimitEditable: true,
    periodDays: 7,
  },
  plan: "week",
  usedPeriod: 12,
  usedToday: 2,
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

describe("me-api: the engine's /api/v1/me mapped to the copied session shape", () => {
  test("keeps the real plan and counters and fills the fields the account server omits", async () => {
    const { client } = testClient(() => Response.json(meBody));

    const me = await fetchMe(client);

    expect(me.plan).toBe("week");
    expect(me.limits).toEqual(meBody.limits);
    expect(me.usedToday).toBe(2);
    expect(me.usedPeriod).toBe(12);
    expect(me.aiBudgetLeftMicros).toBe(4_500_000);
    expect(me.user).toEqual({
      email: "jamie@example.test",
      emailVerified: false,
      id: "usr_1",
      name: "Jamie Doe",
      role: "",
    });
    expect(me.adminOrigin).toBeNull();
    expect(me.socialProviders).toEqual([]);
  });

  test("asks the engine's me route with the bearer token", async () => {
    const { calls, client } = testClient(() => Response.json(meBody));

    await fetchMe(client);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/me");
    expect(calls[0]?.init.method).toBe("GET");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer tok_test",
    );
  });

  test("a null name becomes an empty name, never a made-up one", () => {
    const me = meFromEngine({
      ...meBody,
      plan: "trial",
      user: { email: "sam@example.test", id: "usr_2", name: null },
    });

    expect(me.user?.name).toBe("");
    expect(me.plan).toBe("trial");
  });

  test("the desktop build offers no Admin Portal link, even to an owner", () => {
    const session = meFromEngine(meBody);

    const owner = {
      ...session,
      adminOrigin: "https://admin.example.test",
      user: {
        email: "jamie@example.test",
        emailVerified: false,
        id: "usr_1",
        name: "Jamie Doe",
        role: "owner",
      },
    };

    expect(adminPortalHref(owner)).toBeNull();
  });

  test("no role means no admin portal, while the URL helpers still behave", () => {
    const me = meFromEngine(meBody);

    expect(adminPortalHref(me)).toBeNull();
    expect(adminPortalHref(undefined)).toBeNull();
    expect(
      isCrossOrigin(
        "https://admin.example.test/admin",
        "http://127.0.0.1:4777",
      ),
    ).toBe(true);
    expect(
      isCrossOrigin("http://127.0.0.1:4777/x", "http://127.0.0.1:4777"),
    ).toBe(false);
    expect(
      handoffHref(
        "https://admin.example.test",
        "/admin/usage",
        "?page=2",
        "#top",
      ),
    ).toBe("https://admin.example.test/admin/usage?page=2#top");
    expect(handoffHref("not a url", "/admin", "")).toBe("/admin");
    expect(adminHostOf("https://admin.example.test:8443/x")).toBe(
      "admin.example.test:8443",
    );
    expect(adminHostOf("not a url")).toBe("not a url");
  });
});
