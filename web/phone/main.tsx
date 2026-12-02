import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";

import { createPhoneRouter } from "../src/phone/app.tsx";

const root = globalThis.document.querySelector("#root");

if (root === null) {
  throw new Error("The phone app needs a #root element");
}

// The phone follows the system colour scheme. An inline theme script would be blocked by the phone's policy.
if (globalThis.matchMedia("(prefers-color-scheme: dark)").matches) {
  globalThis.document.documentElement.classList.add("dark");
}

// Reads are live; a background refresh should never flash a loading state over a screen that already has numbers.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: true, staleTime: 15_000 },
  },
});

if ("serviceWorker" in navigator) {
  try {
    await navigator.serviceWorker.register("/app/sw.js", {
      scope: "/app/",
      type: "module",
    });
  } catch {
    // The app still works online without its offline shell, so a refused registration is not an error to show.
  }
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createPhoneRouter()} />
    </QueryClientProvider>
  </StrictMode>,
);
