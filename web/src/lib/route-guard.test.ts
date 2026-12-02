import { describe, expect, test } from "bun:test";

import { allowsUnonboarded } from "./route-guard.ts";

describe("route guard: an unonboarded account may still finish account and billing pages", () => {
  test("allows every page that owns its own reason", () => {
    for (const path of [
      "/profile/account",
      "/profile/billing",
      "/settings",
      "/settings/billing",
      "/settings/billing/plans",
      "/settings/delete",
      "/settings/export",
      "/settings/support-access",
    ]) {
      expect(allowsUnonboarded(path, "")).toBe(true);
    }
  });

  test("sends every other path back to onboarding", () => {
    expect(allowsUnonboarded("/home", "")).toBe(false);
    expect(allowsUnonboarded("/board", "?preview=1")).toBe(false);
    expect(allowsUnonboarded("/tracker", "")).toBe(false);
    expect(allowsUnonboarded("/tracker", "?card=declined")).toBe(false);
  });

  test("lets the Tracker settle a Checkout or trial return", () => {
    expect(allowsUnonboarded("/tracker", "?card=verified")).toBe(true);
    expect(allowsUnonboarded("/tracker", "?billing=success")).toBe(true);
    expect(allowsUnonboarded("/tracker", "?billing=success&plan=week")).toBe(
      true,
    );
  });
});
