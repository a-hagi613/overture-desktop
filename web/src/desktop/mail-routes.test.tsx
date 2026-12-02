// desktop: unit test for the desktop-only mailbox route (`docs/SPEC.md` §12, issue #182).

import { describe, expect, test } from "bun:test";

import { desktopMailRoutes } from "./mail-routes.tsx";

describe("desktopMailRoutes", () => {
  test("exports the mailbox path for the shell to mount", () => {
    expect(desktopMailRoutes.map((route) => route.path)).toEqual([
      "/desktop/mail",
    ]);
  });

  test("loads the page lazily with a route error element", () => {
    for (const route of desktopMailRoutes) {
      expect(route.element).toBeDefined();
      expect(route.errorElement).toBeDefined();
    }
  });
});
