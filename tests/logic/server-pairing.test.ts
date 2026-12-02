import { describe, expect, test } from "bun:test";

import {
  PAIRING_TTL_MS,
  finishRefusal,
  pairingExpiry,
  pairingState,
} from "@overture/server/pairing-rules";

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0);

const OWN = {
  userId: "user_a",
  expiresAt: new Date(NOW + PAIRING_TTL_MS).toISOString(),
  consumedAt: null,
};

describe("§13 pairing rules", () => {
  test("a pairing expires five minutes after the desktop opens it", () => {
    expect(pairingExpiry(NOW)).toBe(
      new Date(NOW + 5 * 60 * 1000).toISOString(),
    );
  });

  test("a valid finish by the same account is allowed", () => {
    expect(
      finishRefusal(OWN, {
        userId: "user_a",
        nowMs: NOW,
        authKeyMatches: true,
      }),
    ).toBeNull();
  });

  test("a second finish is refused as consumed (single use)", () => {
    expect(
      finishRefusal(
        { ...OWN, consumedAt: new Date(NOW).toISOString() },
        { userId: "user_a", nowMs: NOW + 1000, authKeyMatches: true },
      ),
    ).toEqual({ status: 409, error: "pairing_consumed" });
  });

  test("a finish after the window is refused as expired", () => {
    expect(
      finishRefusal(OWN, {
        userId: "user_a",
        nowMs: NOW + PAIRING_TTL_MS,
        authKeyMatches: true,
      }),
    ).toEqual({ status: 410, error: "pairing_expired" });
  });

  test("another account, a wrong auth key and an unknown pairing all look identical", () => {
    const notFound = { status: 404, error: "pairing_not_found" } as const;

    expect(
      finishRefusal(OWN, {
        userId: "user_b",
        nowMs: NOW,
        authKeyMatches: true,
      }),
    ).toEqual(notFound);
    expect(
      finishRefusal(OWN, {
        userId: "user_a",
        nowMs: NOW,
        authKeyMatches: false,
      }),
    ).toEqual(notFound);
    expect(
      finishRefusal(null, {
        userId: "user_a",
        nowMs: NOW,
        authKeyMatches: false,
      }),
    ).toEqual(notFound);
  });

  test("the desktop sees waiting, then paired after the phone finishes, or expired", () => {
    expect(pairingState(OWN, NOW)).toBe("waiting");
    expect(
      pairingState(
        { ...OWN, consumedAt: new Date(NOW).toISOString() },
        NOW + 1,
      ),
    ).toBe("paired");
    expect(pairingState(OWN, NOW + PAIRING_TTL_MS)).toBe("expired");
  });
});
