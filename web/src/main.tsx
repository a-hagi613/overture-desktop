import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import type { RouteObject } from "react-router";

import { copy } from "../shared/copy.ts";
// desktop
import { desktopPathEnabled } from "./lib/desktop-features.ts";
import { ThemeProvider } from "./lib/theme.tsx";
import { appRoutes } from "./route-table.tsx";
// desktop: desktop-only surfaces (Health, Live view) and the update banner, outside the copied route table.
import { desktopHealthRoutes } from "./desktop/health-routes.tsx";
import { desktopPairingRoutes } from "./desktop/pairing-routes.tsx";
import { desktopMailRoutes } from "./desktop/mail-routes.tsx";
import { DesktopUpdateBanner } from "./desktop/update-banner.tsx";

/**
 * desktop: drops every route whose surface `DESKTOP_FEATURES` switches off, and any layout route left empty by that.
 * The copied route table stays byte-identical; only this bootstrap decides what the desktop build mounts.
 * @param routes The route objects to filter.
 * @returns The routes the desktop build mounts.
 */
function desktopRoutes(routes: RouteObject[]): RouteObject[] {
  return routes.flatMap((route) => {
    if (route.path !== undefined && !desktopPathEnabled(route.path)) {
      return [];
    }

    if (route.children === undefined) {
      return [route];
    }

    const children = desktopRoutes(route.children);

    return children.length === 0 && route.path === undefined ? [] : [{ ...route, children }];
  });
}

const PRELOAD_RELOAD_KEY = "overture.preload-reloaded";

globalThis.addEventListener("vite:preloadError", (event) => {
  const marker = `${globalThis.location.pathname}${globalThis.location.search}`;

  try {
    if (globalThis.sessionStorage.getItem(PRELOAD_RELOAD_KEY) === marker) {
      return;
    }

    globalThis.sessionStorage.setItem(PRELOAD_RELOAD_KEY, marker);
  } catch {
    return;
  }

  event.preventDefault();
  globalThis.location.reload();
});

// desktop: the desktop build mounts only the routes its feature map ships.
const router = createBrowserRouter([
  ...desktopRoutes(appRoutes),
  ...desktopHealthRoutes,
  ...desktopPairingRoutes,
  ...desktopMailRoutes,
]);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

const rootElement = document.querySelector("#root");

if (rootElement === null) {
  throw new Error(copy.app.rootMissing);
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={250}>
          <DesktopUpdateBanner />
          <RouterProvider router={router} />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);

// desktop: the Overture service worker (sw.ts) is not part of the desktop build; the app runs in the Tauri shell.
