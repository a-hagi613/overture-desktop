/**
 * The desktop Health and Live view routes (issue #182).
 *
 * The coordinator mounts `desktopHealthRoutes` in `web/src/main.tsx`. Each page is a lazy route object, the way
 * `web/src/route-table.tsx` loads Overture's pages, so the desktop bundle only downloads a surface when it opens.
 */

import { lazy } from "react";
import type { ComponentType } from "react";
import type { RouteObject } from "react-router";

import { RouteErrorElement } from "../components/route-error-element.tsx";

function lazyRoute<TKey extends string>(
  load: () => Promise<Record<TKey, ComponentType>>,
  exportName: TKey,
) {
  return lazy(async () => {
    const loaded = await load();

    return { default: loaded[exportName] };
  });
}

const HealthPage = lazyRoute(
  async () => import("./health-page.tsx"),
  "HealthPage",
);

const LivePage = lazyRoute(async () => import("./live-page.tsx"), "LivePage");

/** The desktop Health and Live view routes, for `main.tsx` to mount inside the app shell. */
export const desktopHealthRoutes: RouteObject[] = [
  {
    path: "/health",
    element: <HealthPage />,
    errorElement: <RouteErrorElement />,
  },
  { path: "/live", element: <LivePage />, errorElement: <RouteErrorElement /> },
];
