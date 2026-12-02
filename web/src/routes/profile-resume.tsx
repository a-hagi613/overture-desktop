import { PageHeader } from "../components/page-header.tsx";
import { ResumePanel } from "../components/profile-pages/resume-panel.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/resume`: Overture's Resume & Cover Letter page.
 * @returns The resume page.
 */
export function ProfileResumeRoute() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.resumeTitle} />
      <ResumePanel />
    </div>
  );
}
