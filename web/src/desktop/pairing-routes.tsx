import type { RouteObject } from "react-router";

/**
 * The desktop's phone-pairing, recovery and sign-in routes (issue #182, `docs/SPEC.md` §11.1, §13, §14.1). The
 * coordinator mounts these beside the copied Overture route table; each screen loads as its own chunk.
 */
export const desktopPairingRoutes: RouteObject[] = [
  {
    path: "/desktop/pair",
    lazy: async () => {
      const { PhonePairingPage } = await import("./phone-pairing-page.tsx");

      return { Component: PhonePairingPage };
    },
  },
  {
    path: "/desktop/recovery",
    lazy: async () => {
      const { RecoveryPage } = await import("./recovery-page.tsx");

      return { Component: RecoveryPage };
    },
  },
  {
    path: "/desktop/sign-in",
    lazy: async () => {
      const { DesktopSignInPage } = await import("./sign-in-page.tsx");

      return { Component: DesktopSignInPage };
    },
  },
];
