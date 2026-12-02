import { copy } from "../lib/copy.ts";

/**
 * `/profile/resume`: the resume page. The desktop reads the resume during setup and shows its facts on Your details,
 * so this page says so and links there.
 * @returns The resume page.
 */
export function ProfileResumeRoute() {
  return (
    <section aria-labelledby="resume-title" className="space-y-3">
      <h1 className="text-workspace-title" id="resume-title">
        {copy.settings.resumeHeading}
      </h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {copy.settings.resumeNote}
      </p>
    </section>
  );
}
