import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";

import { createAppRouter } from "./app.tsx";
import { Toaster } from "./components/ui/sonner.tsx";
import { queryClient } from "./lib/query-client.ts";
import { ThemeProvider } from "./lib/theme.tsx";

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("The Overture UI needs a #root element");
}

const appRouter = createAppRouter();

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={appRouter} />
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
