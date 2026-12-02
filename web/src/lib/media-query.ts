import { useEffect, useState } from "react";

/**
 * Tracks a CSS media query, so the shell can switch between the sidebar, the rail and the sheet.
 * @param query The media query, such as `(min-width: 1280px)`.
 * @returns Whether the query matches right now.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => globalThis.matchMedia(query).matches,
  );

  useEffect(() => {
    const list = globalThis.matchMedia(query);

    const update = () => {
      setMatches(list.matches);
    };

    update();
    list.addEventListener("change", update);

    return () => {
      list.removeEventListener("change", update);
    };
  }, [query]);

  return matches;
}
