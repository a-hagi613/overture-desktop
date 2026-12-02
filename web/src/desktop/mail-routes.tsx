// desktop: the desktop-only verification mail route (`docs/SPEC.md` §12, issue #182).

/**
 * The mailbox route: `/desktop/mail`, outside the copied Overture route table because Overture's Settings screen
 * is a server-hosted surface the desktop engine replaces. The coordinator mounts `desktopMailRoutes` in
 * `web/src/main.tsx`.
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

const MailPage = lazyRoute(async () => import("./mail-page.tsx"), "MailPage");

/** The desktop mailbox route, for `main.tsx` to mount inside the app shell. */
export const desktopMailRoutes: RouteObject[] = [
  {
    path: "/desktop/mail",
    element: <MailPage />,
    errorElement: <RouteErrorElement />,
  },
];
