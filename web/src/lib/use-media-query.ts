import { useSyncExternalStore } from "react";

/**
 * Whether a CSS media query matches, and stays in step when the window resizes.
 * @param query A media query, such as `(min-width: 1024px)`.
 * @returns True while the query matches.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = globalThis.matchMedia(query);

      list.addEventListener("change", notify);

      return () => {
        list.removeEventListener("change", notify);
      };
    },
    () => globalThis.matchMedia(query).matches,
    () => false,
  );
}
