import type { FactValues } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { missingGapFacts } from "../../lib/gap-facts.ts";
import { useFacts, useSaveFacts } from "../../lib/onboarding-api.ts";
import { GapsForm } from "./gaps-form.tsx";
import { LoadingNote } from "./loading-note.tsx";

/**
 * Step 3: only the facts the resume did not answer. Each one is saved as a confirmed fact (`docs/SPEC.md` §7.0).
 * @param props Called after the facts are saved.
 * @param props.onSaved Called after the facts are saved.
 * @returns The gaps form, or a note when nothing is missing.
 */
export function GapsStep({ onSaved }: { onSaved: () => void }) {
  const facts = useFacts();
  const save = useSaveFacts();

  if (facts.isPending) {
    return <LoadingNote label={copy.loading.facts} />;
  }

  if (facts.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.gaps.loadFailed}
      </p>
    );
  }

  const values: FactValues = facts.data.facts;

  return (
    <GapsForm
      failed={save.isError}
      key={facts.dataUpdatedAt}
      missing={missingGapFacts(values)}
      onSave={(answers) => save.mutate(answers, { onSuccess: onSaved })}
      saving={save.isPending}
    />
  );
}
