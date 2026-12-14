/**
 * Desktop sign-in (`docs/SPEC.md` §11.1): PKCE, the loopback callback, one-time state, the token exchange and the
 * sealed token store. Everything is injected, so no test opens a browser or touches a network.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { z } from "zod";

import { settings } from "@overture/shared/db/desktop-schema";

import { challengeFor } from "../../engine/src/auth/pkce.ts";
import {
  createSignInService,
  SignInError,
} from "../../engine/src/auth/service.ts";
import { createEncryptedTokenStore } from "../../engine/src/auth/token-store.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const ENGINE_PORT = 48_123;
const SERVER_ORIGIN = "https://overture-next.example.test";
const TOKEN = "device-token-abcdef";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const harness of harnesses.splice(0)) {
    harness.close();
  }
});

/**
 * A deterministic random source; both values are still well-formed base64url text.
 * @param length How many bytes to make.
 * @returns The bytes.
 */
function fixedRandom(length: number): Uint8Array {
  return new Uint8Array(length).fill(7);
}

interface FakeServer {
  calls: { init: RequestInit; url: string }[];
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  setChallenge: (challenge: string) => void;
  setMeStatus: (status: number) => void;
}

/**
 * Stands in for the Overture account server: it checks the PKCE verifier exactly as the Worker does.
 * @returns The recorder and the transport.
 */
function fakeServer(): FakeServer {
  const calls: { init: RequestInit; url: string }[] = [];
  let challenge = "";
  let meStatus = 200;

  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ init, url });

      if (url.endsWith("/v1/desktop/token")) {
        const body = z
          .object({ code: z.string(), verifier: z.string() })
          .parse(JSON.parse(z.string().parse(init.body)));

        const valid =
          body.code === "one-time-code" &&
          challenge !== "" &&
          (await challengeFor(body.verifier)) === challenge;

        return valid
          ? Response.json({
              expiresAt: "2027-03-01T00:00:00.000Z",
              token: TOKEN,
            })
          : Response.json({ error: "invalid_grant" }, { status: 400 });
      }

      if (url.endsWith("/v1/billing")) {
        return Response.json({
          cancelAtPeriodEnd: false,
          currentPeriodEnd: null,
          enabled: true,
          hasCustomer: false,
          plan: "trial",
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
          status: null,
        });
      }

      if (url.endsWith("/v1/billing/checkout")) {
        return Response.json({ url: "https://checkout.stripe.test/session" });
      }

      if (url.endsWith("/v1/billing/portal")) {
        return Response.json({ url: "https://billing.stripe.test/session" });
      }

      if (url.endsWith("/v1/me")) {
        if (meStatus !== 200) {
          return Response.json({ error: "signed_out" }, { status: meStatus });
        }

        return Response.json({
          aiBudgetLeftMicros: 1000,
          limits: {
            applications: 3,
            dailyCap: 10,
            dailyLimitEditable: true,
            periodDays: null,
          },
          plan: "trial",
          usedPeriod: 0,
          usedToday: 0,
          user: { email: "ada@example.test", id: "user-1", name: "Ada" },
        });
      }

      return new Response("not found", { status: 404 });
    },
    setChallenge: (next) => {
      challenge = next;
    },
    setMeStatus: (status) => {
      meStatus = status;
    },
  };
}

/**
 * A sign-in service over one token store whose account server can be taken off the network and brought back.
 * @returns The service, the store and the switch.
 */
function setupNetwork(): Setup & { offline: (down: boolean) => void } {
  const engine = createHarness();
  const server = fakeServer();
  const opened: string[] = [];
  const tokenStore = createEncryptedTokenStore(engine);
  let down = false;

  const service = createSignInService({
    callbackPort: () => ENGINE_PORT,
    clock: engine.clock,
    fetch: async (url, init) => {
      if (down) {
        throw new TypeError("fetch failed");
      }

      return await server.fetch(url, init);
    },
    openBrowser: async (url) => {
      opened.push(url);
      await Promise.resolve();
    },
    randomBytes: fixedRandom,
    serverOrigin: SERVER_ORIGIN,
    tokenStore,
  });

  harnesses.push(engine);

  return {
    engine,
    offline: (next) => {
      down = next;
    },
    opened,
    server,
    service,
    tokenStore,
  };
}

describe("staying signed in offline", () => {
  test("answers with the last account answer while the server is unreachable", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);

    const online = await network.service.me();

    network.offline(true);

    expect(await network.service.me()).toEqual(online);
    expect(online.kind).toBe("ok");
    expect(network.tokenStore.get()).toBe(TOKEN);
  });

  test("answers with the last account answer while the server fails", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);

    const online = await network.service.me();

    network.server.setMeStatus(503);

    expect(await network.service.me()).toEqual(online);
  });

  test("has nothing to answer with before the first answer", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    network.offline(true);

    expect(await network.service.me()).toEqual({ kind: "unreachable" });
  });

  test("a token revoked while offline signs out once the server is back, and stays out", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    await network.service.me();
    network.offline(true);
    network.server.setMeStatus(401);

    expect((await network.service.me()).kind).toBe("ok");

    network.offline(false);

    expect(await network.service.me()).toEqual({ kind: "signed_out" });
    expect(network.tokenStore.get()).toBeNull();
    expect(network.tokenStore.getAccount()).toBeNull();

    network.offline(true);

    expect(await network.service.me()).toEqual({ kind: "signed_out" });
  });

  test("a 401 from billing forgets the stored answer too", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    await network.service.me();

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clock: network.engine.clock,
      fetch: async () =>
        await Promise.resolve(new Response("{}", { status: 401 })),
      openBrowser: async () => await Promise.resolve(),
      serverOrigin: SERVER_ORIGIN,
      tokenStore: network.tokenStore,
    });

    await service.billing();

    expect(network.tokenStore.getAccount()).toBeNull();
  });

  test("signing out forgets the stored answer", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    await network.service.me();
    network.service.signOut();

    expect(network.tokenStore.getAccount()).toBeNull();
  });

  test("a new device token never inherits the previous account's answer", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    await network.service.me();
    network.tokenStore.set("another-device-token");
    network.offline(true);

    expect(await network.service.me()).toEqual({ kind: "unreachable" });
  });

  test("an answer that arrives after sign-out is not stored", async () => {
    const engine = createHarness();
    const server = fakeServer();
    const tokenStore = createEncryptedTokenStore(engine);
    const gate = Promise.withResolvers<null>();

    harnesses.push(engine);
    tokenStore.set(TOKEN);

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clock: engine.clock,
      fetch: async (url, init) => {
        await gate.promise;

        return await server.fetch(url, init);
      },
      openBrowser: async () => await Promise.resolve(),
      serverOrigin: SERVER_ORIGIN,
      tokenStore,
    });

    const pending = service.me();

    service.signOut();
    gate.resolve(null);
    await pending;

    expect(tokenStore.getAccount()).toBeNull();
  });

  test("seals the stored answer like the token", async () => {
    const network = setupNetwork();

    network.tokenStore.set(TOKEN);
    await network.service.me();

    const row = network.engine.database.db
      .select()
      .from(settings)
      .all()
      .find((entry) => entry.key === "auth.account");

    expect(row?.value.startsWith("v1.")).toBe(true);
    expect(row?.value).not.toContain("ada@example.test");
    expect(network.tokenStore.getAccount()).toContain("ada@example.test");
  });

  test("says whether the account server can be reached, with no token and without sending one", async () => {
    const network = setupNetwork();

    network.server.setMeStatus(401);

    expect(await network.service.serverReachable()).toBe(true);
    expect(
      new Headers(network.server.calls.at(-1)?.init.headers).get(
        "authorization",
      ),
    ).toBeNull();

    network.server.setMeStatus(503);

    expect(await network.service.serverReachable()).toBe(false);

    network.offline(true);

    expect(await network.service.serverReachable()).toBe(false);
  });
});

interface Setup {
  engine: EngineHarness;
  opened: string[];
  server: FakeServer;
  service: ReturnType<typeof createSignInService>;
  tokenStore: ReturnType<typeof createEncryptedTokenStore>;
}

function setup(): Setup {
  const engine = createHarness();
  const server = fakeServer();
  const opened: string[] = [];
  const tokenStore = createEncryptedTokenStore(engine);

  const service = createSignInService({
    attemptTtlMs: 10 * 60_000,
    callbackPort: () => ENGINE_PORT,
    clock: engine.clock,
    fetch: async (url, init) => await server.fetch(url, init),
    openBrowser: async (url) => {
      opened.push(url);
      await Promise.resolve();
    },
    randomBytes: fixedRandom,
    serverOrigin: SERVER_ORIGIN,
    tokenStore,
  });

  harnesses.push(engine);

  return { engine, opened, server, service, tokenStore };
}

/**
 * Starts a sign-in and records the challenge the fake server must see.
 * @param testSetup The setup to start.
 * @returns The URL the system browser would open.
 */
async function begin(testSetup: Setup): Promise<URL> {
  const { url } = await testSetup.service.start();
  const parsed = new URL(url);

  testSetup.server.setChallenge(parsed.searchParams.get("challenge") ?? "");

  return parsed;
}

function callbackParams(url: URL, code = "one-time-code"): URLSearchParams {
  return new URLSearchParams({
    code,
    state: url.searchParams.get("state") ?? "",
  });
}

describe("the PKCE sign-in URL (§11.1)", () => {
  test("opens the server's desktop page with the state, S256 challenge and loopback port", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    expect(`${url.origin}${url.pathname}`).toBe(
      `${SERVER_ORIGIN}/desktop/sign-in`,
    );
    expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    expect(url.searchParams.get("challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(url.searchParams.get("port")).toBe(String(ENGINE_PORT));
    expect(testSetup.opened).toEqual([url.toString()]);
  });

  test("a browser that will not open fails the start and leaves no attempt behind", async () => {
    const engine = createHarness();
    const server = fakeServer();
    const tokenStore = createEncryptedTokenStore(engine);

    harnesses.push(engine);

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clock: engine.clock,
      fetch: async (url, init) => await server.fetch(url, init),
      openBrowser: async () => await Promise.reject(new Error("no browser")),
      randomBytes: fixedRandom,
      serverOrigin: SERVER_ORIGIN,
      tokenStore,
    });

    let failure: unknown;

    try {
      await service.start();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(SignInError);

    const page = await service.handleCallback(
      new URLSearchParams({ code: "one-time-code", state: "anything" }),
    );

    expect(page.status).toBe(400);
    expect(server.calls).toHaveLength(0);
  });
});

describe("the loopback callback", () => {
  test("exchanges the code with the verifier, stores the token and never shows it", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    const page = await testSetup.service.handleCallback(callbackParams(url));

    expect(page.status).toBe(200);
    expect(page.html).toContain("You can close this tab");
    expect(page.html).not.toContain(TOKEN);
    expect(testSetup.tokenStore.get()).toBe(TOKEN);

    const exchange = testSetup.server.calls.find((call) =>
      call.url.endsWith("/v1/desktop/token"),
    );

    expect(exchange).toBeDefined();

    const sent = z
      .object({ code: z.string(), verifier: z.string().min(32) })
      .parse(JSON.parse(z.string().parse(exchange?.init.body)));

    expect(sent.code).toBe("one-time-code");
    expect(sent.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/u);
  });

  test("refuses a state that does not match, without spending the real attempt", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    const wrong = await testSetup.service.handleCallback(
      new URLSearchParams({ code: "one-time-code", state: "wrong-state" }),
    );

    expect(wrong.status).toBe(400);
    expect(wrong.html).not.toContain(TOKEN);
    expect(testSetup.tokenStore.get()).toBeNull();
    expect(testSetup.server.calls).toHaveLength(0);

    // The real state still works, because a stray page did not consume the attempt.
    const right = await testSetup.service.handleCallback(callbackParams(url));

    expect(right.status).toBe(200);
    expect(testSetup.tokenStore.get()).toBe(TOKEN);
  });

  test("refuses a replayed callback and exchanges only once", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    const first = await testSetup.service.handleCallback(callbackParams(url));
    const second = await testSetup.service.handleCallback(callbackParams(url));

    expect(first.status).toBe(200);
    expect(second.status).toBe(400);
    expect(second.html).toContain("already used");
    expect(
      testSetup.server.calls.filter((call) =>
        call.url.endsWith("/v1/desktop/token"),
      ),
    ).toHaveLength(1);
  });

  test("refuses an attempt after the ten-minute window", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    testSetup.engine.clock.set("2026-12-01T10:11:00.000Z");

    const page = await testSetup.service.handleCallback(callbackParams(url));

    expect(page.status).toBe(400);
    expect(page.html).toContain("expired");
    expect(testSetup.server.calls).toHaveLength(0);
  });

  test("a refused exchange leaves the store empty", async () => {
    const testSetup = setup();
    const url = await begin(testSetup);

    const page = await testSetup.service.handleCallback(
      callbackParams(url, "wrong-code"),
    );

    expect(page.status).toBe(400);
    expect(testSetup.tokenStore.get()).toBeNull();
  });

  test("an unreachable account server is a 502 and leaves the store empty", async () => {
    const engine = createHarness();
    const tokenStore = createEncryptedTokenStore(engine);

    harnesses.push(engine);

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clock: engine.clock,
      fetch: async () => await Promise.reject(new Error("offline")),
      openBrowser: async () => await Promise.resolve(),
      randomBytes: fixedRandom,
      serverOrigin: SERVER_ORIGIN,
      tokenStore,
    });

    const { url } = await service.start();
    const state = new URL(url).searchParams.get("state") ?? "";

    const page = await service.handleCallback(
      new URLSearchParams({ code: "one-time-code", state }),
    );

    expect(page.status).toBe(502);
    expect(tokenStore.get()).toBeNull();
  });
});

describe("the engine's /v1/me proxy", () => {
  test("is signed out until the token store holds a token", async () => {
    const testSetup = setup();

    expect(await testSetup.service.me()).toEqual({ kind: "signed_out" });
    expect(testSetup.server.calls).toHaveLength(0);

    testSetup.tokenStore.set(TOKEN);

    const outcome = await testSetup.service.me();

    expect(outcome.kind).toBe("ok");
    expect(testSetup.server.calls[0]?.init.headers).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
    });
  });

  test("drops a revoked token and reports signed out", async () => {
    const testSetup = setup();

    testSetup.tokenStore.set(TOKEN);
    testSetup.server.setMeStatus(401);

    expect(await testSetup.service.me()).toEqual({ kind: "signed_out" });
    expect(testSetup.tokenStore.get()).toBeNull();
  });

  test("reports unreachable without dropping the token", async () => {
    const engine = createHarness();
    const tokenStore = createEncryptedTokenStore(engine);

    harnesses.push(engine);
    tokenStore.set(TOKEN);

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clock: engine.clock,
      fetch: async () => await Promise.reject(new Error("offline")),
      openBrowser: async () => await Promise.resolve(),
      serverOrigin: SERVER_ORIGIN,
      tokenStore,
    });

    expect(await service.me()).toEqual({ kind: "unreachable" });
    expect(tokenStore.get()).toBe(TOKEN);
  });

  test("signing out clears the store", async () => {
    const testSetup = setup();

    testSetup.tokenStore.set(TOKEN);
    testSetup.service.signOut();

    expect(testSetup.tokenStore.get()).toBeNull();
    expect(await testSetup.service.me()).toEqual({ kind: "signed_out" });
  });

  test("signing out also forgets the phone pairing, so a signed-out desktop serves no phone", () => {
    const engine = createHarness();
    const tokenStore = createEncryptedTokenStore(engine);
    let pairingForgotten = 0;

    harnesses.push(engine);
    tokenStore.set(TOKEN);

    const service = createSignInService({
      callbackPort: () => ENGINE_PORT,
      clearRelayPairing: () => {
        pairingForgotten += 1;
      },
      clock: engine.clock,
      fetch: async () => await Promise.reject(new Error("offline")),
      openBrowser: async () => await Promise.resolve(),
      serverOrigin: SERVER_ORIGIN,
      tokenStore,
    });

    service.signOut();

    expect(pairingForgotten).toBe(1);
    expect(tokenStore.get()).toBeNull();
  });
});

describe("the engine's billing proxy (§11.2)", () => {
  test("reads the plan and opens Checkout in the system browser", async () => {
    const testSetup = setup();

    testSetup.tokenStore.set(TOKEN);

    const outcome = await testSetup.service.billing();

    expect(outcome).toMatchObject({
      billing: { enabled: true, plan: "trial" },
      kind: "ok",
    });

    const opened = await testSetup.service.startCheckout("week");

    expect(opened.url).toBe("https://checkout.stripe.test/session");
    expect(testSetup.opened).toContain("https://checkout.stripe.test/session");

    const checkoutCall = testSetup.server.calls.find((call) =>
      call.url.endsWith("/v1/billing/checkout"),
    );

    expect(checkoutCall?.init.body).toBe(JSON.stringify({ plan: "week" }));
    expect(new Headers(checkoutCall?.init.headers).get("authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  test("is signed out without a device token", async () => {
    const testSetup = setup();

    expect(await testSetup.service.billing()).toEqual({ kind: "signed_out" });

    let caught: unknown;

    try {
      await testSetup.service.startCheckout("week");
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ code: "signed_out" });
  });
});

describe("the sealed token store", () => {
  test("stores the token encrypted, never as the plain value", () => {
    const testSetup = setup();

    testSetup.tokenStore.set(TOKEN);

    const row = testSetup.engine.database.db
      .select()
      .from(settings)
      .all()
      .find((entry) => entry.key === "auth.deviceToken");

    expect(row?.value.startsWith("v1.")).toBe(true);
    expect(row?.value).not.toContain(TOKEN);
    expect(testSetup.tokenStore.get()).toBe(TOKEN);
  });

  test("returns null, never ciphertext, under another database key", () => {
    const testSetup = setup();

    testSetup.tokenStore.set(TOKEN);

    const other = createHarness();
    const otherStore = createEncryptedTokenStore(other);

    harnesses.push(other);

    const row = testSetup.engine.database.db
      .select()
      .from(settings)
      .all()
      .find((entry) => entry.key === "auth.deviceToken");

    if (row !== undefined) {
      other.database.db.insert(settings).values(row).run();
    }

    expect(otherStore.get()).toBeNull();
  });
});
