import { copy } from "../../lib/copy.ts";
import { useTheme } from "../../lib/theme-context.ts";
import { Button } from "../ui/button.tsx";

/**
 * Switches between the Ember light and dark themes.
 * @returns A button that names the theme it switches to.
 */
export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const label = theme === "dark" ? copy.nav.themeToLight : copy.nav.themeToDark;

  return (
    <Button onClick={toggleTheme} size="sm" variant="ghost">
      {label}
    </Button>
  );
}
