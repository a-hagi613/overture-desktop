import { PageHeader } from "../components/page-header.tsx";
import { SavedAnswers } from "../components/profile-pages/saved-answers.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/answers`: Saved answers, Overture's page. Your details shows the same component.
 * @returns The saved answers page.
 */
export function ProfileAnswersRoute() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.savedAnswersHeading} />
      <div className="min-w-0 max-w-4xl">
        <SavedAnswers />
      </div>
    </div>
  );
}
