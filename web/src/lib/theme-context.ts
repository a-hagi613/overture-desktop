import { createContext, useContext } from "react";

import type { ThemeMode } from "./theme-mode.ts";

export interface ThemeState {
  theme: ThemeMode;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeState>({
  theme: "light",
  toggleTheme: () => undefined,
});

/**
 * @returns The current theme and a toggle for it.
 */
export function useTheme(): ThemeState {
  return useContext(ThemeContext);
}
