import { describe, expect, test } from "bun:test";

import { desktopHealthRoutes } from "./health-routes.tsx";

describe("desktopHealthRoutes", () => {
  test("exports the Health and Live view paths for the shell to mount", () => {
    expect(desktopHealthRoutes.map((route) => route.path)).toEqual([
      "/health",
      "/live",
    ]);
  });

  test("loads each page lazily with a route error element", () => {
    for (const route of desktopHealthRoutes) {
      expect(route.element).toBeDefined();
      expect(route.errorElement).toBeDefined();
    }
  });
});
