import { describe, expect, test } from "bun:test";

import { createHttpQuotaClient } from "../../engine/src/submit/quota.ts";

/** Satisfies the async-function lint rule without doing work. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

/** §11.2: no claim, no submit; a release gives the claim back. */
describe("§11.2 the quota client", () => {
  const server = "https://overture-next.example.test/";

  test("claims before a submit and parses the remaining count", async () => {
    const calls: { url: string; init: RequestInit }[] = [];

    const client = createHttpQuotaClient({
      send: async (url, init) => {
        calls.push({ init, url });
        await settle();

        return Response.json({ remainingToday: 4 }, { status: 200 });
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    expect(await client.claim("app-1")).toEqual({
      kind: "granted",
      remainingToday: 4,
    });
    expect(calls[0]?.url).toBe(
      "https://overture-next.example.test/v1/quota/claim",
    );
    expect(calls[0]?.init.headers).toEqual({
      authorization: "Bearer device-token",
      "content-type": "application/json",
    });
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ applicationId: "app-1" }),
    );
  });

  test("maps a refusal, a signed-out user and an unreachable server", async () => {
    const refusing = createHttpQuotaClient({
      send: async () => {
        await settle();

        return Response.json({ reason: "daily_cap" }, { status: 429 });
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    const signedOut = createHttpQuotaClient({
      send: async () => {
        await settle();

        return Response.json({}, { status: 401 });
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    const noToken = createHttpQuotaClient({
      send: async () => {
        await settle();

        return Response.json({});
      },
      serverOrigin: server,
      token: () => null,
    });

    const offline = createHttpQuotaClient({
      send: async () => {
        await settle();

        throw new Error("offline");
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    expect(await refusing.claim("app-1")).toEqual({
      kind: "refused",
      reason: "daily_cap",
    });
    expect(await signedOut.claim("app-1")).toEqual({ kind: "signed_out" });
    expect(await noToken.claim("app-1")).toEqual({ kind: "signed_out" });
    expect(await offline.claim("app-1")).toEqual({ kind: "unreachable" });
  });

  test("releases by application id and never throws when the server is down", async () => {
    const calls: { url: string; body: BodyInit | null | undefined }[] = [];

    const client = createHttpQuotaClient({
      send: async (url, init) => {
        calls.push({ body: init.body, url });
        await settle();

        return Response.json({ released: true });
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    await client.release("app-1");

    expect(calls).toEqual([
      {
        body: JSON.stringify({ applicationId: "app-1" }),
        url: "https://overture-next.example.test/v1/quota/release",
      },
    ]);

    const offline = createHttpQuotaClient({
      send: async () => {
        await settle();

        throw new Error("offline");
      },
      serverOrigin: server,
      token: () => "device-token",
    });

    await offline.release("app-1");
  });
});
