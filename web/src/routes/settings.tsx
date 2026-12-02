import { lazy, Suspense } from "react";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { SettingsNav } from "../components/settings/settings-nav.tsx";
import { copy } from "../lib/copy.ts";

/** The sections that need the account, preferences, bank, mail and diagnostics; loaded after the heading. */
const SettingsSections = lazy(async () => {
  const { SettingsSections: Body } =
    await import("../components/settings/settings-sections.tsx");

  return { default: Body };
});

/**
 * Settings (`docs/SPEC.md` §7.0): preferences, limits, guesses, account, question bank, recovery and diagnostics.
 * The heading and the section links are the shell, so a slow connection or a cold chunk never leaves the screen
 * blank and a long page stays navigable.
 * @returns The Settings screen.
 */
export function SettingsRoute() {
  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-workspace-title">{copy.settings.heading}</h1>
      </header>
      <SettingsNav />
      <Suspense fallback={<LoadingNote label={copy.loading.settings} />}>
        <SettingsSections />
      </Suspense>
    </div>
  );
}
