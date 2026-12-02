import { QueryClient } from "@tanstack/react-query";

/** One query client for the desktop UI. The engine is on loopback, so a short stale window is enough. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});
