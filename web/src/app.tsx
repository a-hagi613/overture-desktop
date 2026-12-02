import { createBrowserRouter } from "react-router";
import type { RouteObject } from "react-router";

import { RootLayout } from "./components/layout/root-layout.tsx";
import { LoadingNote } from "./components/onboarding/loading-note.tsx";
import { copy } from "./lib/copy.ts";
import { HomeRedirect } from "./routes/home-redirect.tsx";

/**
 * Route-level code splitting: the frame and the redirect load with the first paint, and each screen is a chunk
 * fetched when the person opens it. The review and board screens carry the most (cards, forms, the live socket),
 * so a cold start no longer downloads them before showing onboarding.
 */

/** Routes P7 (review and board) owns: the review queue, the board, the detail, Needs you and Health. */
export const reviewAndBoardRoutes: RouteObject[] = [
  {
    path: "ready",
    lazy: async () => {
      const { ReadyRoute } = await import("./routes/ready.tsx");

      return { Component: ReadyRoute };
    },
  },
  {
    path: "review",
    lazy: async () => {
      const { ReviewRoute } = await import("./routes/review.tsx");

      return { Component: ReviewRoute };
    },
  },
  {
    path: "board",
    lazy: async () => {
      const { BoardRoute } = await import("./routes/board.tsx");

      return { Component: BoardRoute };
    },
  },
  {
    path: "applications/:id",
    lazy: async () => {
      const { ApplicationDetailRoute } =
        await import("./routes/application-detail.tsx");

      return { Component: ApplicationDetailRoute };
    },
  },
  {
    path: "needs-you",
    lazy: async () => {
      const { NeedsYouRoute } = await import("./routes/needs-you.tsx");

      return { Component: NeedsYouRoute };
    },
  },
  {
    path: "health",
    lazy: async () => {
      const { HealthRoute } = await import("./routes/health.tsx");

      return { Component: HealthRoute };
    },
  },
];

/** Dev-only gallery of the shared page primitives. Registered only in development, so production builds exclude it. */
const devOnlyRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: "/__primitives",
        lazy: async () => {
          const { PrimitivesGalleryRoute } =
            await import("./routes/primitives-gallery.tsx");

          return { Component: PrimitivesGalleryRoute };
        },
      },
    ]
  : [];

/** The whole desktop route table. Onboarding and Settings belong to P6; everything else is `reviewAndBoardRoutes`. */
export const appRoutes: RouteObject[] = [
  ...devOnlyRoutes,
  {
    element: <RootLayout />,
    HydrateFallback: () => <LoadingNote label={copy.home.checking} />,
    children: [
      { index: true, element: <HomeRedirect /> },
      {
        path: "home",
        lazy: async () => {
          const { HomeRoute } = await import("./routes/home.tsx");

          return { Component: HomeRoute };
        },
      },
      {
        path: "matches",
        lazy: async () => {
          const { MatchesRoute } = await import("./routes/matches.tsx");

          return { Component: MatchesRoute };
        },
      },
      { path: "onboarding", element: <HomeRedirect /> },
      {
        path: "onboarding/:step",
        lazy: async () => {
          const { OnboardingStepRoute } =
            await import("./routes/onboarding-step.tsx");

          return { Component: OnboardingStepRoute };
        },
      },
      {
        path: "settings",
        lazy: async () => {
          const { SettingsRoute } = await import("./routes/settings.tsx");

          return { Component: SettingsRoute };
        },
      },
      ...reviewAndBoardRoutes,
    ],
  },
];

/**
 * @returns The browser router for the desktop UI. Create it once, at start-up.
 */
export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}
