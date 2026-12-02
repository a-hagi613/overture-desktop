import { copy } from "../../lib/copy.ts";
import { useFacts } from "../../lib/onboarding-api.ts";
import { preferencesFromFacts } from "../../lib/preferences-values.ts";
import { LoadingNote } from "./loading-note.tsx";
import { PreferencesForm } from "./preferences-form.tsx";

/**
 * Onboarding Step 4: the same Preferences form Settings uses, started from the resume's current employer so the
 * one employer the search must always skip is already filled in (`docs/SPEC.md` §7.0).
 * @param props The submit label and what happens after a save.
 * @param props.submitLabel The button's label.
 * @param props.onSaved Called once the profile is saved.
 * @returns The step, or a loading note while the facts load.
 */
export function PreferencesStep({
  onSaved,
  submitLabel,
}: {
  onSaved: () => void;
  submitLabel: string;
}) {
  const facts = useFacts();

  if (facts.isPending) {
    return <LoadingNote label={copy.loading.facts} />;
  }

  return (
    <PreferencesForm
      initial={preferencesFromFacts(facts.data?.facts ?? {})}
      onSaved={onSaved}
      submitLabel={submitLabel}
    />
  );
}
