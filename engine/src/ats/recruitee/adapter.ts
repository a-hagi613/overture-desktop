import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

import { RECRUITEE_FORM_SELECTOR, recruiteeApplyUrl } from "./reader.ts";

/**
 * The Recruitee filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/recruitee.ts`: the candidate form lives at the
 * posting's `/c/new` page, answers are written by control name, and a successful send replaces the form with
 * Recruitee's thank-you copy.
 */

const recruiteeConfig: HostedFormConfig = {
  ats: "recruitee",
  applyUrl: recruiteeApplyUrl,
  confirmation: { formSelector: RECRUITEE_FORM_SELECTOR },
  formSelector: RECRUITEE_FORM_SELECTOR,
  resume: {
    fieldName: "candidate[cv]",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Recruitee adapter registered in `engine/src/ats/index.ts`. */
export const recruiteeAdapter = createHostedAdapter(recruiteeConfig);
