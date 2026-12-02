import { QuestionBankSection } from "../components/settings/question-bank-section.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/answers`: the saved answers an application uses.
 * @returns The saved answers page.
 */
export function ProfileAnswersRoute() {
  return (
    <section aria-labelledby="answers-title" className="space-y-6">
      <h1 className="text-workspace-title" id="answers-title">
        {copy.settings.savedAnswersHeading}
      </h1>
      <QuestionBankSection />
    </section>
  );
}
