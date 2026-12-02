import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { TodaySummarySchema } from "@overture/shared/api";
import { PushConfigResponseSchema } from "@overture/shared/server-api";

import { readViewFrom } from "@overture/web/phone/read-view";
import { base64UrlToBytes, enablePush } from "@overture/web/phone/push-optin";
import type {
  PushOptInDeps,
  PushRegistrationLike,
} from "@overture/web/phone/push-optin";

const SEEN = "2026-12-02T09:00:00.000Z";

/**
 * A promise of a value, for fakes that answer asynchronously.
 * @param value The value to answer with.
 * @returns A promise that resolves to it.
 */
async function settled<T>(value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(value);
  });
}

describe("§13 phone read views", () => {
  const Schema = z.object({ count: z.number() });

  test("an answer that matches the schema is shown as ready", () => {
    expect(
      readViewFrom(
        { kind: "answer", status: 200, body: '{"count":3}' },
        Schema,
        SEEN,
      ),
    ).toEqual({ kind: "ready", value: { count: 3 } });
  });

  test("an answer that does not match is an error, never a guessed value", () => {
    expect(
      readViewFrom(
        { kind: "answer", status: 200, body: '{"count":"three"}' },
        Schema,
        SEEN,
      ),
    ).toEqual({ kind: "error" });
    expect(
      readViewFrom(
        { kind: "answer", status: 200, body: "not json" },
        Schema,
        SEEN,
      ),
    ).toEqual({
      kind: "error",
    });
  });

  test("a non-200 answer is an error", () => {
    expect(
      readViewFrom(
        { kind: "answer", status: 500, body: '{"count":1}' },
        Schema,
        SEEN,
      ),
    ).toEqual({ kind: "error" });
  });

  test("offline keeps the last time the desktop answered, and is never shown as zero", () => {
    expect(readViewFrom({ kind: "offline" }, Schema, SEEN)).toEqual({
      kind: "offline",
      lastSeen: SEEN,
    });
    expect(readViewFrom({ kind: "offline" }, Schema, null)).toEqual({
      kind: "offline",
      lastSeen: null,
    });
  });

  test("an unpaired phone reads as unpaired", () => {
    expect(readViewFrom({ kind: "unpaired" }, Schema, SEEN)).toEqual({
      kind: "unpaired",
    });
  });

  test("the today summary parses with the shared schema", () => {
    const body = JSON.stringify({
      ready: 2,
      needsYou: 1,
      inProgress: 0,
      submittedToday: 4,
      confirmedToday: 3,
      usedToday: 4,
      dailyCap: null,
    });

    expect(
      readViewFrom(
        { kind: "answer", status: 200, body },
        TodaySummarySchema,
        SEEN,
      ),
    ).toMatchObject({ kind: "ready", value: { ready: 2, needsYou: 1 } });
  });
});

/**
 * A push registration that records the key it was asked to subscribe with.
 * @param subscription What the browser reports as the subscription.
 * @param subscription.endpoint The push endpoint.
 * @param subscription.keys The subscription keys, when the browser gives them.
 * @returns The registration and a record of the key it was asked for.
 */
function registrationFor(subscription: {
  endpoint: string;
  keys?: { p256dh?: string; auth?: string };
}) {
  let lastKey: Uint8Array<ArrayBuffer> | null = null;

  const registration: PushRegistrationLike = {
    pushManager: {
      subscribe: async (options) => {
        lastKey = options.applicationServerKey;

        return settled({
          endpoint: subscription.endpoint,
          toJSON: () => ({
            endpoint: subscription.endpoint,
            keys: subscription.keys,
          }),
        });
      },
    },
  };

  return { registration, keyAsked: () => lastKey };
}

/**
 * Opt-in dependencies that succeed unless a test overrides one.
 * @param overrides The dependencies to change.
 * @returns The dependencies.
 */
function depsWith(overrides: Partial<PushOptInDeps>): PushOptInDeps {
  const { registration } = registrationFor({
    endpoint: "https://push.example/endpoint-1",
    keys: { p256dh: "p256", auth: "auth" },
  });

  return {
    supported: true,
    needsHomeScreen: false,
    requestPermission: async () => settled("granted"),
    registration: async () => settled(registration),
    fetchPublicKey: async () => settled("BLkU_pGDKzb7"),
    saveSubscription: async () => settled(true),
    ...overrides,
  };
}

describe("§13 phone push opt-in", () => {
  test("granted permission subscribes with the server key and saves the subscription", async () => {
    const saved: { endpoint: string; p256dh: string; auth: string }[] = [];

    const { registration, keyAsked } = registrationFor({
      endpoint: "https://push.example/endpoint-2",
      keys: { p256dh: "p256", auth: "auth" },
    });

    const outcome = await enablePush(
      depsWith({
        registration: async () => settled(registration),
        saveSubscription: async (body) => {
          saved.push(body);

          return settled(true);
        },
      }),
    );

    expect(outcome).toEqual({ kind: "on" });
    expect(saved).toEqual([
      {
        endpoint: "https://push.example/endpoint-2",
        p256dh: "p256",
        auth: "auth",
      },
    ]);
    expect(keyAsked()).not.toBeNull();
    expect([...(keyAsked() ?? [])]).toEqual([
      ...base64UrlToBytes("BLkU_pGDKzb7"),
    ]);
  });

  test("a refused permission leaves the phone unsubscribed and says so", async () => {
    expect(
      await enablePush(
        depsWith({ requestPermission: async () => settled("denied") }),
      ),
    ).toEqual({ kind: "denied" });
  });

  test("a browser without push says unsupported, without asking", async () => {
    let asked = false;

    expect(
      await enablePush(
        depsWith({
          supported: false,
          requestPermission: async () => {
            asked = true;

            return settled("granted");
          },
        }),
      ),
    ).toEqual({ kind: "unsupported" });
    expect(asked).toBe(false);
  });

  test("an iOS browser outside the Home Screen app is told to add the app first", async () => {
    expect(await enablePush(depsWith({ needsHomeScreen: true }))).toEqual({
      kind: "needs_home_screen",
    });
  });

  test("a server with no VAPID key is an error, never a silent success", async () => {
    expect(
      await enablePush(depsWith({ fetchPublicKey: async () => settled(null) })),
    ).toEqual({ kind: "error" });
  });

  test("a server that refuses the subscription is an error", async () => {
    expect(
      await enablePush(
        depsWith({ saveSubscription: async () => settled(false) }),
      ),
    ).toEqual({ kind: "error" });
  });

  test("a subscription the browser returns without keys is an error", async () => {
    const { registration } = registrationFor({
      endpoint: "https://push.example/e",
    });

    expect(
      await enablePush(
        depsWith({ registration: async () => settled(registration) }),
      ),
    ).toEqual({ kind: "error" });
  });
});

describe("§13 VAPID configuration reply", () => {
  test("the config route answers the public key or null", () => {
    expect(
      PushConfigResponseSchema.safeParse({ publicKey: null }).success,
    ).toBe(true);
  });
});
