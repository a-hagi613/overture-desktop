import { describe, expect, test } from "bun:test";

import {
  DESKTOP_FEATURES,
  DESKTOP_FEATURE_NAMES,
  SurfaceUnavailableError,
  isDesktopFeatureEnabled,
  unavailableSurface,
} from "./desktop-features.ts";

describe("the desktop feature map", () => {
  test("lists every surface Overture's server powers, all switched off", () => {
    expect([...DESKTOP_FEATURE_NAMES]).toStrictEqual([
      "inbox",
      "calendar",
      "calendar-feed",
      "notifications",
      "admin",
      "code-wait",
      "turnstile",
    ]);

    for (const feature of DESKTOP_FEATURE_NAMES) {
      expect(DESKTOP_FEATURES[feature]).toBe(false);
      expect(isDesktopFeatureEnabled(feature)).toBe(false);
    }
  });

  test("maps every switched-off surface to its typed unavailable result", () => {
    for (const feature of DESKTOP_FEATURE_NAMES) {
      expect(DESKTOP_FEATURES[feature]).toBe(false);
      expect(unavailableSurface(feature)).toStrictEqual({
        reason: "surface_disabled",
        status: "unavailable",
        surface: feature,
      });
    }
  });

  test("carries the surface on the error an adapter throws", () => {
    const failure = new SurfaceUnavailableError("inbox");

    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe("SurfaceUnavailableError");
    expect(failure.status).toBe("unavailable");
    expect(failure.reason).toBe("surface_disabled");
    expect(failure.surface).toBe("inbox");
    expect(failure.message).toContain("inbox");
  });
});
