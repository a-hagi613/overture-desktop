import { copy } from "../lib/copy.ts";
import { FactsSection } from "../components/settings/facts-section.tsx";

/**
 * `/profile/details`: Your details, the confirmed facts and their edits.
 * @returns The details page.
 */
export function ProfileDetailsRoute() {
  return (
    <div className="space-y-6">
      <h1 className="text-workspace-title">{copy.settings.sectionDetails}</h1>
      <FactsSection />
    </div>
  );
}
