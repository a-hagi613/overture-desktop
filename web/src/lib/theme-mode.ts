/** The two themes `DESIGN.md` defines: Ember light and Ember dark. */
export type ThemeMode = "light" | "dark";

/** The localStorage key the saved theme lives under. */
export const THEME_STORAGE_KEY = "overture.theme";

/**
 * Picks the theme to show. A saved choice wins; otherwise the system setting decides.
 * @param saved The stored value, or null when nothing was saved.
 * @param systemPrefersDark Whether the operating system asks for dark mode.
 * @returns The theme to apply.
 */
export function resolveThemeMode(
  saved: string | null,
  systemPrefersDark: boolean,
): ThemeMode {
  if (saved === "light" || saved === "dark") {
    return saved;
  }

  return systemPrefersDark ? "dark" : "light";
}
