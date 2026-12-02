import { createBrowserRouter } from "react-router";
import type { RouteObject } from "react-router";

import { AppFrame } from "./components/layout/app-frame.tsx";
import { HomeRedirect } from "./routes/home-redirect.tsx";
import { OnboardingStepRoute } from "./routes/onboarding-step.tsx";
import { ApplicationDetailRoute } from "./routes/application-detail.tsx";
import { BoardRoute } from "./routes/board.tsx";
import { HealthRoute } from "./routes/health.tsx";
import { NeedsYouRoute } from "./routes/needs-you.tsx";
import { ReadyRoute } from "./routes/ready.tsx";
import { ReviewRoute } from "./routes/review.tsx";
import { SettingsRoute } from "./routes/settings.tsx";

/** Routes P7 (review and board) owns: the review queue, the board, the detail, Needs you and Health. */
export const reviewAndBoardRoutes: RouteObject[] = [
  { path: "ready", element: <ReadyRoute /> },
  { path: "review", element: <ReviewRoute /> },
  { path: "board", element: <BoardRoute /> },
  { path: "applications/:id", element: <ApplicationDetailRoute /> },
  { path: "needs-you", element: <NeedsYouRoute /> },
  { path: "health", element: <HealthRoute /> },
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
