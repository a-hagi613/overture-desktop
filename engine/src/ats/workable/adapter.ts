import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

import { WORKABLE_FORM_SELECTOR } from "./reader.ts";

/**
 * The Workable filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/workable.ts`: one hosted form marked
 * `data-ui="application-form"`, answers written by control name and then by label, and a successful send
 * replaces the form with Workable's thank-you copy.
 */

const workableConfig: HostedFormConfig = {
  ats: "workable",
  confirmation: { formSelector: WORKABLE_FORM_SELECTOR },
  formSelector: WORKABLE_FORM_SELECTOR,
  resume: {
    fieldName: "resume",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Workable adapter registered in `engine/src/ats/index.ts`. */
export const workableAdapter = createHostedAdapter(workableConfig);
