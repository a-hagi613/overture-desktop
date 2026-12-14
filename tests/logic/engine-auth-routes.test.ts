/**
 * The engine-facing sign-in routes (`docs/SPEC.md` §11.1, §15): the UI starts sign-in, the browser lands on the
 * engine's loopback callback, and the engine proxies `/v1/me` without ever handing the device token to the UI.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { z } from "zod";

import {
  AuthSignInResponseSchema,
  AuthSignOutResponseSchema,
} from "@overture/shared";
import { MeResponseSchema } from "@overture/shared/server-api";

import { challengeFor } from "../../engine/src/auth/pkce.ts";
import { createSignInService } from "../../engine/src/auth/service.ts";
import { createEncryptedTokenStore } from "../../engine/src/auth/token-store.ts";
import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const DEVICE_TOKEN = "device-token-route-test";
const SERVER_ORIGIN = "https://overture-next.example.test";

/** A network that starts up; each test copies it and flips `down`. */
const ONLINE = { down: false };

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

function fixedRandom(length: number): Uint8Array {
  return new Uint8Array(length).fill(9);
}

interface Setup {
  authUrl: (path: string) => string;
  engine: EngineHarness;
  server: EngineServerHandle;
  store: ReturnType<typeof createEncryptedTokenStore>;
}

/**
 * @param network Whether the account server is off the network; flip it to take it down.
 * @returns A running engine over that server.
 */
function setup(network: typeof ONLINE = ONLINE): Setup {
  const engine = createHarness();
  const store = createEncryptedTokenStore(engine);
  const opened: string[] = [];
  let port = 0;
  let challenge = "";

  const auth = createSignInService({
    callbackPort: () => port,
    clock: engine.clock,
    fetch: async (url, init) => {
      if (network.down) {
        throw new TypeError("fetch failed");
      }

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
              token: DEVICE_TOKEN,
            })
          : Response.json({ error: "invalid_grant" }, { status: 400 });
      }

      if (url.endsWith("/v1/me")) {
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
    openBrowser: async (url) => {
      opened.push(url);
      challenge = new URL(url).searchParams.get("challenge") ?? "";
      await Promise.resolve();
    },
    randomBytes: fixedRandom,
    serverOrigin: SERVER_ORIGIN,
    tokenStore: store,
  });

  const server = startEngineServer({
    applications: engine.applications,
    auth,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  ({ port } = server);
  harnesses.push(engine);
  servers.push(server);

  return {
    authUrl: (path) => `${server.url}${path}`,
    engine,
    server,
    store,
  };
}

async function authorized(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);

  headers.set("authorization", `Bearer ${TOKEN}`);
  headers.set("content-type", "application/json");

  return await fetch(path, { ...init, headers });
}

describe("§11.1 the engine's sign-in routes", () => {
  test("keeps answering /api/v1/me while the server is unreachable, and says it is unreachable", async () => {
    const network = { ...ONLINE };
    const testSetup = setup(network);

    testSetup.store.set(DEVICE_TOKEN);

    const me = testSetup.authUrl("/api/v1/me");
    const server = testSetup.authUrl("/api/v1/auth/server");
    const online = await authorized(me);
    const reachable = await authorized(server);

    expect(await reachable.json()).toEqual({ reachable: true });

    network.down = true;

    const offline = await authorized(me);
    const unreachable = await authorized(server);

    expect(offline.status).toBe(200);
    expect(await offline.json()).toEqual(await online.json());
    expect(await unreachable.json()).toEqual({ reachable: false });
  });

  test("starts sign-in, serves the loopback callback without a bearer, and proxies /v1/me", async () => {
    const testSetup = setup();

    const before = await authorized(testSetup.authUrl("/api/v1/me"));

    expect(before.status).toBe(401);

    const started = await authorized(
      testSetup.authUrl("/api/v1/auth/sign-in"),
      { method: "POST" },
    );

    const signIn = AuthSignInResponseSchema.parse(await started.json());
    const url = new URL(signIn.url);

    expect(`${url.origin}${url.pathname}`).toBe(
      `${SERVER_ORIGIN}/desktop/sign-in`,
    );
    expect(url.searchParams.get("port")).toBe(String(testSetup.server.port));
    expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    expect(url.searchParams.get("challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);

    // The browser arrives on the engine's own loopback port with no bearer token.
    const callback = await fetch(
      testSetup.authUrl(
        `/auth/callback?code=one-time-code&state=${String(url.searchParams.get("state"))}`,
      ),
    );

    expect(callback.status).toBe(200);
    expect(callback.headers.get("cache-control")).toBe("no-store");
    expect(callback.headers.get("content-type")).toContain("text/html");
    expect(await callback.text()).toContain("You can close this tab");

    const signedIn = await authorized(testSetup.authUrl("/api/v1/me"));

    expect(signedIn.status).toBe(200);

    const body = await signedIn.text();

    expect(MeResponseSchema.parse(JSON.parse(body)).user.email).toBe(
      "ada@example.test",
    );
    // The device token is the engine's, never the UI's.
    expect(body).not.toContain(DEVICE_TOKEN);
    expect(body).not.toContain("device-token");

    const signedOut = await authorized(
      testSetup.authUrl("/api/v1/auth/sign-out"),
      { method: "POST" },
    );

    expect(AuthSignOutResponseSchema.parse(await signedOut.json())).toEqual({
      ok: true,
    });
    expect(testSetup.store.get()).toBeNull();
    expect((await authorized(testSetup.authUrl("/api/v1/me"))).status).toBe(
      401,
    );
  });

  test("refuses the callback for a state it did not issue", async () => {
    const testSetup = setup();

    await authorized(testSetup.authUrl("/api/v1/auth/sign-in"), {
      method: "POST",
    });

    const callback = await fetch(
      testSetup.authUrl("/auth/callback?code=one-time-code&state=not-this-one"),
    );

    expect(callback.status).toBe(400);
    expect(await callback.text()).not.toContain(DEVICE_TOKEN);
    expect(testSetup.store.get()).toBeNull();
  });

  test("the callback is not an /api route and carries no CORS grant", async () => {
    const testSetup = setup();

    const callback = await fetch(
      testSetup.authUrl("/auth/callback?code=x&state=y"),
      { headers: { origin: "https://evil.example" } },
    );

    expect(callback.status).toBe(403);
    expect(callback.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("the account routes still require the engine bearer token", async () => {
    const testSetup = setup();

    expect((await fetch(testSetup.authUrl("/api/v1/me"))).status).toBe(401);
    expect(
      (
        await fetch(testSetup.authUrl("/api/v1/auth/sign-in"), {
          method: "POST",
        })
      ).status,
    ).toBe(401);
  });
});
