import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { ThemeContext } from "./theme-context.ts";
import { resolveThemeMode, THEME_STORAGE_KEY } from "./theme-mode.ts";
import type { ThemeMode } from "./theme-mode.ts";

function readSavedTheme(): string | null {
  try {
    return globalThis.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Applies the Ember light or dark theme to the document and remembers the user's choice (`DESIGN.md` §2).
 * @param props The app tree.
 * @param props.children The app tree.
 * @returns The provider.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(() =>
    resolveThemeMode(
      readSavedTheme(),
      globalThis.matchMedia("(prefers-color-scheme: dark)").matches,
    ),
  );

  useLayoutEffect(() => {
    globalThis.document.documentElement.classList.toggle(
      "dark",
      theme === "dark",
    );

    try {
      globalThis.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Private windows can refuse storage; the theme still applies for this session.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  }, []);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
