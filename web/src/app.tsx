import type { ComponentType } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import type { RouteObject } from "react-router";

import { ACCOUNT_DEFAULT_TAB } from "./components/settings/account-tabs.ts";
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

/**
 * @param path The route path.
 * @param load Loads the route's page component.
 * @returns A lazily loaded route.
 */
function lazyRoute(
  path: string,
  load: () => Promise<{ Component: ComponentType }>,
): RouteObject {
  return { path, lazy: load };
}

/**
 * Profile and Account settings (`docs/SPEC.md` §7.0). Each sub-page is its own route, loaded when it is opened, so no
 * page scrolls forever; the paths match the sidebar's Profile group.
 */
const profileRoutes: RouteObject[] = [
  lazyRoute("profile", async () => ({
    Component: (await import("./routes/profile-hub.tsx")).ProfileHubRoute,
  })),
  lazyRoute("profile/details", async () => ({
    Component: (await import("./routes/profile-details.tsx"))
      .ProfileDetailsRoute,
  })),
  lazyRoute("profile/preferences", async () => ({
    Component: (await import("./routes/profile-preferences.tsx"))
      .ProfilePreferencesRoute,
  })),
  lazyRoute("profile/resume", async () => ({
    Component: (await import("./routes/profile-resume.tsx")).ProfileResumeRoute,
  })),
  lazyRoute("profile/answers", async () => ({
    Component: (await import("./routes/profile-answers.tsx"))
      .ProfileAnswersRoute,
  })),
  lazyRoute("profile/billing", async () => ({
    Component: (await import("./routes/profile-billing.tsx"))
      .ProfileBillingRoute,
  })),
  {
    path: "profile/account",
    lazy: async () => ({
      Component: (await import("./routes/profile-account.tsx"))
        .ProfileAccountRoute,
    }),
    children: [
      {
        index: true,
        element: <Navigate replace to={ACCOUNT_DEFAULT_TAB} />,
      },
      lazyRoute("limits", async () => ({
        Component: (await import("./routes/account-limits.tsx"))
          .AccountLimitsRoute,
      })),
      lazyRoute("mail", async () => ({
        Component: (await import("./routes/account-mail.tsx")).AccountMailRoute,
      })),
      lazyRoute("phone", async () => ({
        Component: (await import("./routes/account-phone.tsx"))
          .AccountPhoneRoute,
      })),
      lazyRoute("recovery", async () => ({
        Component: (await import("./routes/account-recovery.tsx"))
          .AccountRecoveryRoute,
      })),
      lazyRoute("diagnostics", async () => ({
        Component: (await import("./routes/account-diagnostics.tsx"))
          .AccountDiagnosticsRoute,
      })),
    ],
  },
  // The old /settings paths keep working: each one opens its new home.
  { path: "settings", element: <Navigate replace to="/profile/details" /> },
  {
    path: "settings/details",
    element: <Navigate replace to="/profile/details" />,
  },
  {
    path: "settings/preferences",
    element: <Navigate replace to="/profile/preferences" />,
  },
  {
    path: "settings/resume",
    element: <Navigate replace to="/profile/answers" />,
  },
  {
    path: "settings/account",
    element: <Navigate replace to="/profile/billing" />,
  },
  {
    path: "settings/limits",
    element: <Navigate replace to="/profile/account/limits" />,
  },
  {
    path: "settings/mail",
    element: <Navigate replace to="/profile/account/mail" />,
  },
  {
    path: "settings/phone",
    element: <Navigate replace to="/profile/account/phone" />,
  },
  {
    path: "settings/recovery",
    element: <Navigate replace to="/profile/account/recovery" />,
  },
  {
    path: "settings/diagnostics",
    element: <Navigate replace to="/profile/account/diagnostics" />,
  },
];

/** The whole desktop route table. Onboarding and Settings belong to P6; everything else is `reviewAndBoardRoutes`. */
export const appRoutes: RouteObject[] = [
  ...devOnlyRoutes,
  {
    element: <RootLayout />,
    HydrateFallback: () => <LoadingNote label={copy.home.checking} />,
    children: [
      { index: true, element: <HomeRedirect /> },
      { path: "onboarding", element: <HomeRedirect /> },
      {
        path: "onboarding/:step",
        lazy: async () => {
          const { OnboardingStepRoute } =
            await import("./routes/onboarding-step.tsx");

          return { Component: OnboardingStepRoute };
        },
      },
      ...profileRoutes,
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
