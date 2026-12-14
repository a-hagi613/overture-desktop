import { describe, expect, test } from "bun:test";

import { fetchBillingState, openPortal, startCheckout } from "./billing-api.ts";
import { createEngineClient } from "./engine-client.ts";

const meBody = {
  aiBudgetLeftMicros: 1000,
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

const billingBody = {
  cancelAtPeriodEnd: false,
  currentPeriodEnd: "2026-12-09T10:00:00.000Z",
  enabled: true,
  hasCustomer: true,
  plan: "week",
  plans: [
    {
      applications: 50,
      available: true,
      kind: "week",
      periodDays: 7,
      priceUsd: 9.99,
    },
    {
      applications: 250,
      available: true,
      kind: "month",
      periodDays: 30,
      priceUsd: 29.99,
    },
  ],
  status: "active",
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
 * Answers each engine billing or me call with the matching fixture.
 * @param me The me answer.
 * @param billing The billing answer.
 * @returns The responder.
 */
function accountResponder(
  me: JsonFixture,
  billing: JsonFixture,
): (url: string) => Response {
  return (url) =>
    url.endsWith("/api/v1/me") ? Response.json(me) : Response.json(billing);
}

describe("billing-api: the desktop plan answer shaped as Overture's billing state", () => {
  test("a weekly plan keeps the real allowance, period end and customer flag", async () => {
    const { client } = testClient(accountResponder(meBody, billingBody));

    const state = await fetchBillingState(client);

    expect(state.unlimited).toBe(false);
    expect(state.plan).toBe("week");
    expect(state.planKind).toBe("week");
    expect(state.enabled).toBe(true);
    expect(state.status).toBe("active");
    expect(state.customer).toBe(true);
    expect(state.planApplications).toBe(50);
    expect(state.applicationsLeft).toBe(38);
    expect(state.currentPeriodEnd).toBe(Date.parse("2026-12-09T10:00:00.000Z"));
    expect(state.balance.paid).toEqual({ granted: 50, left: 38, used: 12 });
    expect(state.balance.trial).toEqual({ granted: 0, left: 0, used: 0 });
    expect(state.balance.used).toBe(12);
  });

  test("a trial account gets the trial allowance and no paid row", async () => {
    const { client } = testClient(
      accountResponder(
        {
          ...meBody,
          limits: {
            applications: 3,
            dailyCap: 10,
            dailyLimitEditable: true,
            periodDays: null,
          },
          plan: "trial",
          usedPeriod: 1,
        },
        {
          ...billingBody,
          currentPeriodEnd: null,
          hasCustomer: false,
          plan: "trial",
          status: null,
        },
      ),
    );

    const state = await fetchBillingState(client);

    expect(state.plan).toBeNull();
    expect(state.planKind).toBe("trial");
    expect(state.planApplications).toBe(3);
    expect(state.applicationsLeft).toBe(2);
    expect(state.balance.trial).toEqual({ granted: 3, left: 2, used: 1 });
    expect(state.balance.paid).toEqual({ granted: 0, left: 0, used: 0 });
    expect(state.currentPeriodEnd).toBeNull();
  });

  test("the owner plan is marked unlimited and keeps no quota numbers", async () => {
    const { client } = testClient(
      accountResponder(
        {
          ...meBody,
          limits: {
            applications: null,
            dailyCap: null,
            dailyLimitEditable: true,
            periodDays: null,
          },
          plan: "owner",
        },
        { ...billingBody, plan: "owner" },
      ),
    );

    const state = await fetchBillingState(client);

    expect(state.unlimited).toBe(true);
    expect(state.planKind).toBe("none");
    expect(state.plan).toBeNull();
    expect(state.planApplications).toBe(0);
    expect(state.applicationsLeft).toBe(0);
  });

  test("startCheckout posts the chosen plan and returns the hosted URL the engine opened", async () => {
    const { calls, client } = testClient(() =>
      Response.json({ ok: true, url: "https://checkout.stripe.test/session" }),
    );

    const url = await startCheckout("month", client);

    expect(url).toBe("https://checkout.stripe.test/session");
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/billing/checkout");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ plan: "month" }));
  });

  test("openPortal posts to the portal route and returns its URL", async () => {
    const { calls, client } = testClient(() =>
      Response.json({ ok: true, url: "https://billing.stripe.test/portal" }),
    );

    const url = await openPortal(client);

    expect(url).toBe("https://billing.stripe.test/portal");
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/billing/portal");
    expect(calls[0]?.init.method).toBe("POST");
  });
});
