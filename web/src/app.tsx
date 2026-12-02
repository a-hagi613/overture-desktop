import { createBrowserRouter } from "react-router";
import type { RouteObject } from "react-router";

import { AppFrame } from "./components/layout/app-frame.tsx";
import { HomeRedirect } from "./routes/home-redirect.tsx";
import { OnboardingStepRoute } from "./routes/onboarding-step.tsx";
import { PlaceholderRoute } from "./routes/placeholder.tsx";
import { SettingsRoute } from "./routes/settings.tsx";

/**
 * Routes P7 (review and board) owns. They are placeholders here, so the frame and navigation already link to them.
 * P7 replaces each placeholder element in place; it does not edit the onboarding or settings routes.
 */
export const reviewAndBoardRoutes: RouteObject[] = [
  { path: "review", element: <PlaceholderRoute name="Review" /> },
  { path: "board", element: <PlaceholderRoute name="Board" /> },
  { path: "needs-you", element: <PlaceholderRoute name="Needs you" /> },
  { path: "health", element: <PlaceholderRoute name="Health" /> },
];

/** The whole desktop route table. Onboarding and Settings belong to P6; everything else is `reviewAndBoardRoutes`. */
export const appRoutes: RouteObject[] = [
  {
    element: <AppFrame />,
    children: [
      { index: true, element: <HomeRedirect /> },
      { path: "onboarding", element: <HomeRedirect /> },
      { path: "onboarding/:step", element: <OnboardingStepRoute /> },
      { path: "settings", element: <SettingsRoute /> },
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
