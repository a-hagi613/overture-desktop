import { createBrowserRouter } from "react-router";
import type { RouteObject } from "react-router";

import { phoneCopy } from "./copy.ts";
import { ApplicationScreen } from "./application-screen.tsx";
import { HealthScreen } from "./health-screen.tsx";
import { ListScreen } from "./list-screen.tsx";
import { PairScreen } from "./pair-screen.tsx";
import { PhoneFrame } from "./phone-frame.tsx";
import { TodayScreen } from "./today-screen.tsx";

/** The phone's address prefix. The Worker serves the app only under it (`docs/SPEC.md` §4.3). */
const PHONE_BASENAME = "/app";

/** The phone's whole route table: read-only sections, one application's timeline, pairing, and an honest 404. */
export const phoneRoutes: RouteObject[] = [
  {
    element: <PhoneFrame />,
    children: [
      { index: true, element: <TodayScreen /> },
      {
        path: "ready",
        element: <ListScreen state="ready" heading={phoneCopy.list.ready} />,
      },
      {
        path: "needs-you",
        element: (
          <ListScreen state="needs_you" heading={phoneCopy.list.needsYou} />
        ),
      },
      {
        path: "submitted",
        element: (
          <ListScreen state="submitted" heading={phoneCopy.list.submitted} />
        ),
      },
      { path: "applications/:id", element: <ApplicationScreen /> },
      { path: "health", element: <HealthScreen /> },
      { path: "pair", element: <PairScreen /> },
      { path: "*", element: <p className="text-sm">{phoneCopy.notFound}</p> },
    ],
  },
];

/**
 * @returns The browser router for the phone app. Created once, at start-up.
 */
export function createPhoneRouter() {
  return createBrowserRouter(phoneRoutes, { basename: PHONE_BASENAME });
}
