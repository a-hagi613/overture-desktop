import { factLabels, isTier2FactKey, TIER_1_FACT_KEYS } from "@overture/shared";
import type { FactKey } from "@overture/shared";
import { useMemo } from "react";

import { copy } from "../../lib/copy.ts";
import { useFacts, useSaveFacts } from "../../lib/onboarding-api.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { Card } from "../ui/card.tsx";
import { FactRow } from "./fact-row.tsx";

/** The details the profile always shows, in Overture's order (`src/shared/key-details.ts`). */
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

/** The key-detail set membership, so "other details" cannot repeat a row. */
const KEY_DETAIL_SET: ReadonlySet<FactKey> = new Set(KEY_DETAIL_KEYS);

/**
 * @param source The fact's stored source.
 * @returns The source chip, or the not-set chip when there is no value.
 */
function sourceChip(source: string | undefined) {
  if (source === undefined) {
    return (
      <span className="rounded-full border border-dashed border-muted-foreground px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        {copy.settings.factsNotSet}
      </span>
    );
  }

  return (
    <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
      {source === "resume"
        ? copy.settings.factsFromResume
        : copy.settings.factsTyped}
    </span>
  );
}

/**
 * Settings → Your details: every confirmed fact, where it came from, and an in-place editor. Ported from Overture
 * `0f52307d:src/web/components/facts-section.tsx` (`docs/SPEC.md` §7.0, §18).
 * @returns The facts card.
 */
export function FactsSection() {
  const facts = useFacts();
  const save = useSaveFacts();

  const sources = useMemo(() => {
    const map = new Map<string, string>();

    for (const entry of facts.data?.entries ?? []) {
      map.set(entry.key, entry.source);
    }

    return map;
  }, [facts.data?.entries]);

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

  function row(key: FactKey) {
    const value = values[key] ?? "";

    return (
      <FactRow
        chip={sourceChip(
          value === "" ? undefined : (sources.get(key) ?? "user"),
        )}
        key={key}
        kind={key === "email" ? "mono" : "serif"}
        label={factLabels[key]}
        onSave={(nextValue) => {
          save.mutate({ [key]: nextValue });
        }}
        saving={save.isPending}
        value={value}
      />
    );
  }

  return (
    <Card ariaLabelledBy="facts-heading" className="space-y-6 p-6">
      <div>
        <h2
          className="font-sans text-panel-title font-semibold"
          id="facts-heading"
        >
          {copy.settings.factsHeading}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.factsIntro}
        </p>
      </div>
      {save.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.factsSaveFailed}
        </p>
      ) : null}
      <section aria-labelledby="key-details-heading">
        <h3
          className="font-sans text-base font-semibold"
          id="key-details-heading"
        >
          {copy.settings.factsKeyDetails}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {copy.settings.factsKeyDetailsNote}
        </p>
        <div className="mt-3">{KEY_DETAIL_KEYS.map((key) => row(key))}</div>
      </section>
      {others.length === 0 ? null : (
        <section
          aria-labelledby="other-details-heading"
          className="border-t border-border pt-5"
        >
          <h3
            className="font-sans text-base font-semibold"
            id="other-details-heading"
          >
            {copy.settings.factsOther}
          </h3>
          <div className="mt-3">{others.map((key) => row(key))}</div>
        </section>
      )}
    </Card>
  );
}
