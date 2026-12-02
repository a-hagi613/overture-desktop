import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
  FRESH_BUDGET,
  admitRelay,
  credentialRole,
  routeFrame,
  takeFrame,
} from "@overture/server/relay-rules";
import type { RelayEnvelope } from "@overture/shared/relay";

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0);

const PAIRED = {
  userId: "user_a",
  expiresAt: new Date(NOW + 60_000).toISOString(),
  consumedAt: new Date(NOW - 1000).toISOString(),
  revokedAt: null,
};

const WAITING = { ...PAIRED, consumedAt: null };

function frame(kind: RelayEnvelope["kind"]): RelayEnvelope {
  return {
    v: 1,
    relayId: "relay_1",
    id: "f1",
    kind,
    counter: 1,
    iv: "A".repeat(16),
    ciphertext: "AAAA",
  };
}

describe("§13 relay admission", () => {
  test("the desktop is admitted to its own pairing, paired or not", () => {
    expect(
      admitRelay(WAITING, { userId: "user_a", role: "desktop" }),
    ).toBeNull();
    expect(
      admitRelay(PAIRED, { userId: "user_a", role: "desktop" }),
    ).toBeNull();
  });

  test("a phone is admitted only after its pairing finished, and only for its own account", () => {
    expect(admitRelay(PAIRED, { userId: "user_a", role: "phone" })).toBeNull();
    expect(admitRelay(WAITING, { userId: "user_a", role: "phone" })).toEqual({
      status: 409,
      error: "pairing_not_finished",
    });
    expect(admitRelay(PAIRED, { userId: "user_b", role: "phone" })).toEqual({
      status: 404,
      error: "pairing_not_found",
    });
    expect(admitRelay(null, { userId: "user_a", role: "phone" })).toEqual({
      status: 404,
      error: "pairing_not_found",
    });
  });

  test("a revoked pairing admits no one", () => {
    const revoked = { ...PAIRED, revokedAt: new Date(NOW).toISOString() };

    expect(admitRelay(revoked, { userId: "user_a", role: "desktop" })).toEqual({
      status: 403,
      error: "pairing_revoked",
    });
    expect(admitRelay(revoked, { userId: "user_a", role: "phone" })).toEqual({
      status: 403,
      error: "pairing_revoked",
    });
  });
});

describe("§13 relay role is bound to the credential", () => {
  test("a device token connects as the desktop and a browser session as the phone", () => {
    expect(credentialRole({ hasDeviceToken: true })).toBe("desktop");
    expect(credentialRole({ hasDeviceToken: false })).toBe("phone");
  });
});

describe("§13 relay frame routing", () => {
  test("the phone's requests go to the desktop, and the desktop's responses go to the phone", () => {
    expect(routeFrame("phone", frame("request"))).toEqual({
      ok: true,
      to: "desktop",
    });
    expect(routeFrame("desktop", frame("response"))).toEqual({
      ok: true,
      to: "phone",
    });
  });

  test("ping goes from the phone to the desktop and pong back", () => {
    expect(routeFrame("phone", frame("ping"))).toEqual({
      ok: true,
      to: "desktop",
    });
    expect(routeFrame("desktop", frame("pong"))).toEqual({
      ok: true,
      to: "phone",
    });
  });

  test("a side may not send the other side's frame kinds", () => {
    expect(routeFrame("phone", frame("response")).ok).toBe(false);
    expect(routeFrame("desktop", frame("request")).ok).toBe(false);
  });

  test("an oversized frame is refused before it is forwarded", () => {
    const huge = { ...frame("request"), ciphertext: "A".repeat(100_000) };

    expect(routeFrame("phone", huge).ok).toBe(false);
  });
});

describe("§13 per-socket frame budget survives hibernation", () => {
  const LIMITS = { maxFrames: 3, windowMs: 1000 } as const;

  const StoredBudgetSchema = z.object({
    windowStart: z.number().nullable(),
    taken: z.number().int().nonnegative(),
  });

  test("a socket may send up to its budget in a window, then is refused until the window ends", () => {
    let state = FRESH_BUDGET;
    const decisions: boolean[] = [];

    for (const at of [0, 10, 20, 30, 999, 1000]) {
      const step = takeFrame(state, at, LIMITS);

      decisions.push(step.allowed);
      state = step.next;
    }

    expect(decisions).toEqual([true, true, true, false, false, true]);
  });

  test("the budget is the stored state, so a hibernated and woken socket keeps its count", () => {
    // A socket hibernates between frames: its state is written to the attachment and read back.
    let stored = JSON.stringify(FRESH_BUDGET);
    const decisions: boolean[] = [];

    for (const at of [0, 10, 20, 30]) {
      const step = takeFrame(
        StoredBudgetSchema.parse(JSON.parse(stored)),
        at,
        LIMITS,
      );

      decisions.push(step.allowed);
      stored = JSON.stringify(step.next);
    }

    expect(decisions).toEqual([true, true, true, false]);
  });

  test("a new window starts from the first frame after it ends", () => {
    const first = takeFrame(FRESH_BUDGET, 5000, LIMITS);

    expect(first.next).toEqual({ windowStart: 5000, taken: 1 });
  });
});
