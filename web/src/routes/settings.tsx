import { lazy, Suspense } from "react";

import { copy } from "../lib/copy.ts";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";

/** The sections that need the account, preferences, bank, mail and diagnostics; loaded after the heading. */
const SettingsSections = lazy(async () => {
  const { SettingsSections: Body } =
    await import("../components/settings/settings-sections.tsx");

  return { default: Body };
});

/**
 * Settings (`docs/SPEC.md` §7.0): preferences, limits, guesses, account, question bank, recovery and diagnostics.
 * The heading is the shell, so a slow connection or a cold chunk never leaves the screen blank.
 * @returns The Settings screen.
 */
export function SettingsRoute() {
  return (
    <div className="space-y-8">
      <header>
        <h1 className="font-serif text-[44px] leading-tight">
          {copy.settings.heading}
        </h1>
      </header>
      <Suspense fallback={<LoadingNote label={copy.loading.settings} />}>
        <SettingsSections />
      </Suspense>
    </div>
  );
}
