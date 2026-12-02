/**
 * The in-page table of contents on Settings (`docs/SPEC.md` §7.0). Every link is a plain anchor: the URL hash owns
 * the destination, so Back and a shared link land on the same section.
 */

import { copy } from "../../lib/copy.ts";

/** The sections in the order the screen renders them. */
const SETTINGS_SECTIONS = [
  { id: "settings-preferences", label: copy.settings.sectionPreferences },
  { id: "settings-details", label: copy.settings.sectionDetails },
  { id: "settings-limits", label: copy.settings.sectionLimits },
  { id: "settings-account", label: copy.settings.sectionAccount },
  { id: "settings-phone", label: copy.settings.sectionPhone },
  { id: "settings-mail", label: copy.settings.sectionMail },
  { id: "settings-bank", label: copy.settings.sectionBank },
  { id: "settings-recovery", label: copy.settings.sectionRecovery },
  { id: "settings-diagnostics", label: copy.settings.sectionDiagnostics },
  { id: "settings-about", label: copy.settings.sectionAbout },
] as const;

/**
 * A short row of links to every Settings section.
 * @returns The section navigation.
 */
export function SettingsNav() {
  return (
    <nav
      aria-label={copy.settings.sectionsLabel}
      className="flex flex-wrap gap-1"
    >
      {SETTINGS_SECTIONS.map((section) => (
        <a
          className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          href={`#${section.id}`}
          key={section.id}
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}
