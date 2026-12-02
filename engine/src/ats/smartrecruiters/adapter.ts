import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

import { SMART_RECRUITERS_FORM_SELECTOR } from "./reader.ts";

/**
 * The SmartRecruiters filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/smartrecruiters.ts` on the shared hosted form: one
 * application form, answers written by control name, and a successful send replaces the form with its
 * thank-you copy.
 */

const smartRecruitersConfig: HostedFormConfig = {
  ats: "smartrecruiters",
  confirmation: { formSelector: SMART_RECRUITERS_FORM_SELECTOR },
  formSelector: SMART_RECRUITERS_FORM_SELECTOR,
  resume: {
    fieldName: "resume",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The SmartRecruiters adapter registered in `engine/src/ats/index.ts`. */
export const smartRecruitersAdapter = createHostedAdapter(
  smartRecruitersConfig,
);
