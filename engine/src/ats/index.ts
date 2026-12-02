import type { Ats } from "@overture/shared/ats";
import type { Page } from "playwright-core";

import { greenhouseAdapter } from "./greenhouse/adapter.ts";
import { ashbyAdapter } from "./ashby/adapter.ts";
import { leverAdapter } from "./lever/adapter.ts";
import { personioAdapter } from "./personio/adapter.ts";
import { recruiteeAdapter } from "./recruitee/adapter.ts";
import { smartRecruitersAdapter } from "./smartrecruiters/adapter.ts";
import { successFactorsAdapter } from "./successfactors/adapter.ts";
import { teamtailorAdapter } from "./teamtailor/adapter.ts";
import { workableAdapter } from "./workable/adapter.ts";
import { workdayAdapter } from "./workday/adapter.ts";

import { bamboohrAdapter } from "./bamboohr/adapter.ts";
import { breezyAdapter } from "./breezy/adapter.ts";
import { gemAdapter } from "./gem/adapter.ts";
import { jazzhrAdapter } from "./jazzhr/adapter.ts";
import { jobviteAdapter } from "./jobvite/adapter.ts";
import { pinpointAdapter } from "./pinpoint/adapter.ts";
import { ripplingAdapter } from "./rippling/adapter.ts";

import type { QuestionFieldType } from "./greenhouse/forms/types.ts";
import { applicantproAdapter } from "./applicantpro/adapter.ts";
import { careerplugAdapter } from "./careerplug/adapter.ts";
import { catsoneAdapter } from "./catsone/adapter.ts";
import { herpAdapter } from "./herp/adapter.ts";
import { hiringthingAdapter } from "./hiringthing/adapter.ts";
import { hireologyAdapter } from "./hireology/adapter.ts";
import { isolvedHireAdapter } from "./isolved-hire/adapter.ts";
import { joinComAdapter } from "./join-com/adapter.ts";
import { manatalAdapter } from "./manatal/adapter.ts";
import { onlyfyAdapter } from "./onlyfy/adapter.ts";
import { paylocityAdapter } from "./paylocity/adapter.ts";
import { softgardenAdapter } from "./softgarden/adapter.ts";
import { zohoRecruitAdapter } from "./zoho-recruit/adapter.ts";

/**
 * The adapter contract every ATS family implements (`docs/SPEC.md` §10.2–§10.5, §21).
 *
 * The executor owns state, pacing, the quota claim and the submit click (P9). An adapter only reads and fills
 * the live form the driver opened, re-reads it for the pre-submit diff, spots a captcha, and recognises the
 * board's confirmation signal. Greenhouse ships first (P8); the other families register the same way in P10–P13.
 */

/** The resume the user approved, ready to upload. */
export interface PlannedResumeFile {
  /** The form control name when the plan knows it. */
  fieldName: string | null;
  filename: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** One approved answer the adapter must write. */
export interface AdapterField {
  fieldName: string | null;
  label: string;
  fieldType: QuestionFieldType;
  required: boolean;
  answer: string | null;
  options: readonly string[];
}

/** Everything one fill needs: the form URL, the approved answers and the approved resume. */
export interface AdapterPlan {
  url: string;
  fields: readonly AdapterField[];
  resume: PlannedResumeFile | null;
}

/** One field the adapter could not fill. */
export interface AdapterFillFailure {
  fieldName: string | null;
  label: string;
  fieldType: QuestionFieldType | null;
}

/**
 * A step only the person can complete, found on the live apply page: email authentication, a one-time code or an
 * identity check. The adapter never does it; the executor parks the application and keeps the page for Live view.
 */
export interface AdapterPersonGate {
  reason: "login_failed" | "code_not_found" | "account_exists";
  /** Value-free copy naming the gate. */
  detail: string;
}

/** The outcome of writing a plan into a live form, before the verifier reads it back. */
export interface AdapterFillReport {
  /** False when no single application form was found (missing, or more than one on the page). */
  formFound: boolean;
  filled: number;
  skipped: number;
  failures: readonly AdapterFillFailure[];
  /** The person-only gate the page showed instead of a form; the executor parks the card for Live view. */
  gate?: AdapterPersonGate | null | undefined;
}

/** What a re-read found wrong with the filled form (§10.4). */
export const ADAPTER_PROBLEM_KINDS = [
  "answer_missing",
  "field_missing",
  "value_mismatch",
  "option_missing",
  "option_not_selected",
  "checkbox_mismatch",
  "file_mismatch",
  "unexpected_required",
] as const;

export type AdapterProblemKind = (typeof ADAPTER_PROBLEM_KINDS)[number];

/** One difference between the approved plan and the live form. */
export interface AdapterProblem {
  kind: AdapterProblemKind;
  fieldName: string | null;
  label: string;
  fieldType: QuestionFieldType | null;
  options: readonly string[];
  answer: string | null;
  /** True when the live form asks for something the plan never covered. */
  unexpected: boolean;
}

/** The pre-submit diff verdict. Only `ok` with no captcha may proceed to Submit (§10.4). */
export interface AdapterVerification {
  outcome: "ok" | "needs_review" | "form_changed";
  problems: readonly AdapterProblem[];
  captcha: { present: boolean; provider: string | null };
}

/** One family's read/fill/verify/confirm implementation. */
export interface AtsAdapter {
  readonly ats: Ats;
  /** The one live form selector the family owns. */
  readonly formSelector: string;
  /**
   * Reports a gate only the person can pass, so the executor parks the application in `needs_you` and keeps the
   * page for Live view. Absent when the family's form has no such gate.
   */
  personGate?: ((page: Page) => Promise<AdapterPersonGate | null>) | undefined;
  /** Opens the form if needed, writes every approved answer and uploads the resume. Never clicks Submit. */
  fill: (page: Page, plan: AdapterPlan) => Promise<AdapterFillReport>;
  /** Re-reads every control from the DOM and diff's it against the plan (§10.4). */
  verify: (page: Page, plan: AdapterPlan) => Promise<AdapterVerification>;
  /** Reports a visible captcha so the executor can pause for Live view (§10.5). */
  captcha: (
    page: Page,
  ) => Promise<{ present: boolean; provider: string | null }>;
  /** Reads the board's confirmation signal after a submit (§10.2). */
  confirmation: (page: Page, jobUrl: string) => Promise<boolean>;
}

export { greenhouseAdapter } from "./greenhouse/adapter.ts";

export { ashbyAdapter } from "./ashby/adapter.ts";

export { leverAdapter } from "./lever/adapter.ts";

export { personioAdapter } from "./personio/adapter.ts";

export { recruiteeAdapter } from "./recruitee/adapter.ts";

export { smartRecruitersAdapter } from "./smartrecruiters/adapter.ts";

export { successFactorsAdapter } from "./successfactors/adapter.ts";

export { teamtailorAdapter } from "./teamtailor/adapter.ts";

export { workableAdapter } from "./workable/adapter.ts";

export { workdayAdapter } from "./workday/adapter.ts";

/** The adapters that ship today, keyed by family. */
export const ATS_ADAPTERS: ReadonlyMap<Ats, AtsAdapter> = new Map<
  Ats,
  AtsAdapter
>([
  ["greenhouse", greenhouseAdapter],
  ["lever", leverAdapter],
  ["ashby", ashbyAdapter],
  ["workable", workableAdapter],
  ["smartrecruiters", smartRecruitersAdapter],
  ["teamtailor", teamtailorAdapter],
  ["recruitee", recruiteeAdapter],
  ["personio", personioAdapter],
  ["manatal", manatalAdapter],
  ["careerplug", careerplugAdapter],
  ["zoho_recruit", zohoRecruitAdapter],
  ["hireology", hireologyAdapter],
  ["softgarden", softgardenAdapter],
  ["join_com", joinComAdapter],
  ["hiringthing", hiringthingAdapter],
  ["paylocity", paylocityAdapter],
  ["isolved_hire", isolvedHireAdapter],
  ["applicantpro", applicantproAdapter],
  ["catsone", catsoneAdapter],
  ["onlyfy", onlyfyAdapter],
  ["herp", herpAdapter],
  ["bamboohr", bamboohrAdapter],
  ["breezy", breezyAdapter],
  ["jazzhr", jazzhrAdapter],
  ["pinpoint", pinpointAdapter],
  ["rippling", ripplingAdapter],
  ["gem", gemAdapter],
  ["jobvite", jobviteAdapter],
  ["successfactors", successFactorsAdapter],
  ["workday", workdayAdapter],
]);

/**
 * Looks up the adapter for a family.
 *
 * @param ats The family from a job row.
 * @returns Its adapter, or null when that family has not shipped yet.
 */
export function adapterFor(ats: Ats): AtsAdapter | null {
  return ATS_ADAPTERS.get(ats) ?? null;
}
