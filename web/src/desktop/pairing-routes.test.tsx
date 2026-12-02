import { describe, expect, test } from "bun:test";

import { desktopPairingRoutes } from "./pairing-routes.tsx";

describe("desktop pairing, recovery and sign-in routes", () => {
  test("exports the three desktop paths, each with a lazy loader", () => {
    expect(desktopPairingRoutes.map((route) => route.path)).toEqual([
      "/desktop/pair",
      "/desktop/recovery",
      "/desktop/sign-in",
    ]);

    expect(
      desktopPairingRoutes.every((route) => route.lazy !== undefined),
    ).toBe(true);
  });
});
