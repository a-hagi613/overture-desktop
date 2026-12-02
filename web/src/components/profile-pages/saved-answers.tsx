import { factLabels, isTier2FactKey, TIER_1_FACT_KEYS } from "@overture/shared";
import type { FactKey } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { useFacts, useSaveFacts } from "../../lib/onboarding-api.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { QuestionBankSection } from "../settings/question-bank-section.tsx";
import { Card } from "../ui/card.tsx";
import { SavedAnswerRow } from "./saved-answer-row.tsx";

/** The details most applications ask for, in Overture's order (`src/shared/key-details.ts`), with the address rows. */
const KEY_DETAIL_KEYS: readonly FactKey[] = [
  "legal_name",
  "email",
  "phone",
  "street_address_line1",
  "street_address_line2",
  "current_city",
  "state_region",
  "postal_code",
  "current_country",
  "work_auth",
  "sponsorship_required",
  "linkedin_url",
  "current_employer",
  "salary_expectation",
  "notice_period",
  "earliest_start",
  "willing_relocate",
  "languages",
];

const KEY_DETAIL_SET: ReadonlySet<FactKey> = new Set(KEY_DETAIL_KEYS);

/**
 * Overture's Saved answers page: the "Your saved answers" card with Key details and Other details, the strengthen
 * card, Learned from Reviews and the source legend. Your details and Saved answers both render this component.
 * @returns The saved answers card.
 */
export function SavedAnswers() {
  const facts = useFacts();
  const save = useSaveFacts();

  if (facts.isPending) {
    return <LoadingNote label={copy.loading.facts} />;
  }

  if (facts.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.factsLoadFailed}
      </p>
    );
  }

  const values = facts.data.facts;

  const others = TIER_1_FACT_KEYS.filter(
    (key) =>
      !KEY_DETAIL_SET.has(key) &&
      !isTier2FactKey(key) &&
      (values[key] ?? "").trim() !== "",
  );

  const row = (key: FactKey) => (
    <SavedAnswerRow
      key={key}
      label={factLabels[key]}
      mono={key === "email"}
      onSave={(next) => {
        save.mutate({ [key]: next });
      }}
      saving={save.isPending}
      value={values[key] ?? ""}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <Card ariaLabelledBy="saved-answers-title" className="p-5 md:p-6">
        <h2
          className="font-sans text-panel-title font-semibold"
          id="saved-answers-title"
        >
          {copy.settings.savedAnswersCardTitle}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.savedAnswersCardIntro}
        </p>
        {save.isError ? (
          <p className="mt-3 text-sm text-need" role="alert">
            {copy.settings.factsSaveFailed}
          </p>
        ) : null}
        <section aria-labelledby="key-details-heading" className="mt-5">
          <h3
            className="font-sans text-base font-semibold"
            id="key-details-heading"
          >
            {copy.settings.factsKeyDetails}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {copy.settings.factsKeyDetailsNote}
          </p>
          <div className="mt-2">{KEY_DETAIL_KEYS.map((key) => row(key))}</div>
        </section>
        {others.length === 0 ? null : (
          <section
            aria-labelledby="other-details-heading"
            className="mt-5 border-t border-border pt-5"
          >
            <h3
              className="font-sans text-base font-semibold"
              id="other-details-heading"
            >
              {copy.settings.factsOther}
            </h3>
            <div className="mt-2">{others.map((key) => row(key))}</div>
          </section>
        )}
      </Card>
      <Card ariaLabelledBy="strengthen-title" className="p-5 md:p-6">
        <h2
          className="font-sans text-panel-title font-semibold"
          id="strengthen-title"
        >
          {copy.settings.strengthenHeading}
        </h2>
        <p className="mt-3 text-sm font-semibold text-foreground">
          {copy.settings.strengthenCaughtUp}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.strengthenBody}
        </p>
      </Card>
      <Card ariaLabelledBy="learned-title" className="p-5 md:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2
            className="font-sans text-panel-title font-semibold"
            id="learned-title"
          >
            {copy.settings.learnedHeading}
          </h2>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.learnedBody}
        </p>
        <div className="mt-4">
          <QuestionBankSection />
        </div>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>{copy.settings.legendNote}</p>
        <div className="flex gap-2">
          <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium">
            {copy.settings.factsFromResume}
          </span>
          <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium">
            {copy.settings.factsTyped}
          </span>
        </div>
      </div>
    </div>
  );
}
