/**
 * The pre-submit diff (`docs/SPEC.md` §2 rule 4, §10.4).
 *
 * Submit is allowed only when three independent comparisons are empty:
 *
 * 1. the answers stored for the application still hash to the `approved_hash` the person saw on the card;
 * 2. the adapter's re-read of the live form reports no difference (missing field, changed value, new required
 *    field, changed file, unselected option or captcha);
 * 3. the live page still identifies the job the application is for (ATS family and posting id), so a redirect
 *    to another employer's form can never receive this application.
 *
 * A fixture URL is exempt from the identity comparison: the fixture board serves the real form shape on a
 * loopback host that no posting-identity parser can read.
 */

import type { Ats } from "@overture/shared/ats";
import type { ApplicationAnswer } from "@overture/shared/api";

import type { AdapterVerification } from "../ats/index.ts";
import { hashAnswers } from "@overture/shared/answers-hash";
import { identifyPostingUrl } from "../sources/identity.ts";
import { isFixtureHost } from "./safety.ts";

/** What the diff needs to know about the application and the live form. */
export interface PreSubmitDiffInput {
  /** The answers stored for the application. */
  answers: readonly ApplicationAnswer[];
  /** The hash the person approved on the card, or null when no approval was recorded. */
  approvedHash: string | null;
  /** The adapter's re-read of the live form. */
  verification: AdapterVerification;
  /** The job identity the application was approved for. */
  job: { ats: Ats; tenant: string; postingId: string };
  /** The URL of the page after the fill. */
  liveUrl: string;
}

/** One difference, named by field id only so no answer value can reach a log. */
export interface DiffProblem {
  kind:
    | "unstored_approval"
    | "approval_changed"
    | "form_problem"
    | "identity_mismatch";
  /** The field id or posting identity label; never a value. */
  fieldId: string | null;
  /** A short, value-free description for the timeline. */
  detail: string;
}

/** The diff verdict. Submit only on `empty`. */
export interface PreSubmitDiff {
  empty: boolean;
  problems: readonly DiffProblem[];
}

/**
 * Compares the live form with what was approved.
 * @param input The stored answers, approved hash, adapter verdict and job identity.
 * @returns The diff; `empty` is true only when no comparison found a difference.
 */
export function preSubmitDiff(input: PreSubmitDiffInput): PreSubmitDiff {
  const problems: DiffProblem[] = [];

  if (input.approvedHash === null || input.approvedHash.trim() === "") {
    problems.push({
      detail: "no approved answers hash is stored",
      fieldId: null,
      kind: "unstored_approval",
    });
  } else if (hashAnswers(input.answers) !== input.approvedHash) {
    problems.push({
      detail: "the stored answers no longer match the approved hash",
      fieldId: null,
      kind: "approval_changed",
    });
  }

  for (const problem of input.verification.problems) {
    problems.push({
      detail: `${problem.kind}:${problem.unexpected ? "unexpected" : "changed"}`,
      fieldId: problem.fieldName,
      kind: "form_problem",
    });
  }

  if (
    input.verification.outcome !== "ok" &&
    input.verification.problems.length === 0
  ) {
    problems.push({
      detail: `adapter reported ${input.verification.outcome}`,
      fieldId: null,
      kind: "form_problem",
    });
  }

  const identity = identityProblem(input);

  if (identity !== null) {
    problems.push(identity);
  }

  return { empty: problems.length === 0, problems };
}

function identityProblem(input: PreSubmitDiffInput): DiffProblem | null {
  let url: URL;

  try {
    url = new URL(input.liveUrl);
  } catch {
    return {
      detail: "the live page URL could not be read",
      fieldId: null,
      kind: "identity_mismatch",
    };
  }

  if (isFixtureHost(url.hostname)) {
    return null;
  }

  const identity = identifyPostingUrl(input.liveUrl, {
    boardToken: input.job.tenant,
    family: input.job.ats,
  });

  if (identity === null) {
    return {
      detail: "the live page does not identify a posting",
      fieldId: null,
      kind: "identity_mismatch",
    };
  }

  if (
    identity.ats !== input.job.ats ||
    identity.postingId !== input.job.postingId
  ) {
    return {
      detail: `the live page is ${identity.ats}/${identity.postingId}`,
      fieldId: null,
      kind: "identity_mismatch",
    };
  }

  return null;
}

/**
 * A value-free summary of a diff for the timeline and the log.
 * @param diff The verdict.
 * @returns The first few problem details.
 */
export function describeDiff(diff: PreSubmitDiff): string {
  return diff.problems
    .slice(0, 4)
    .map((problem) => `${problem.kind}:${problem.fieldId ?? "-"}`)
    .join(", ");
}
