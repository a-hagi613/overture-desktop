/**
 * Needs you list copy and resolution options (`docs/SPEC.md` §6, §15).
 *
 * Plain English for each reason, and which ways out the user gets. Resuming with a typed value only makes sense
 * for the reasons that ask a question; a captcha is solved in Live view, so it never asks for typed input.
 */

import type { NeedsYouReason } from "@overture/shared";

/** The three ways out of `needs_you` (`NeedsYouResolutionSchema` in `/shared`, `docs/SPEC.md` §15). */
export type NeedsYouResolution = "resumed" | "rejected" | "closed";

const REASON_LABELS: Readonly<Record<NeedsYouReason, string>> = {
  captcha: "Captcha to solve",
  new_question: "New question to answer",
  missing_answer: "Required answer missing",
  code_not_found: "Verification code not found",
  login_failed: "Sign-in failed",
  account_exists: "Account already exists",
  diff_mismatch: "Page differs from what you approved",
  adapter_error: "Form could not be read",
  quota_unavailable: "Plan limit or server unreachable",
};

/**
 * A plain-English label for a needs_you reason.
 * @param reason One of the needs_you reasons.
 * @returns The label shown on the Needs you list.
 */
export function reasonLabel(reason: NeedsYouReason): string {
  return REASON_LABELS[reason];
}

export interface ResolutionOption {
  resolution: NeedsYouResolution;
  /** True when the user must type a value (for example the missing answer) before this option works. */
  needsValue: boolean;
}

const VALUE_REASONS: ReadonlySet<NeedsYouReason> = new Set([
  "new_question",
  "missing_answer",
  "code_not_found",
]);

/**
 * The resolution buttons a reason offers. Every reason can be rejected or closed.
 * @param reason One of the needs_you reasons.
 * @returns The options in display order.
 */
export function needsYouResolutionsFor(
  reason: NeedsYouReason,
): ResolutionOption[] {
  return [
    { resolution: "resumed", needsValue: VALUE_REASONS.has(reason) },
    { resolution: "rejected", needsValue: false },
    { resolution: "closed", needsValue: false },
  ];
}
