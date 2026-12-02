import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

import { TEAMTAILOR_FORM_SELECTOR, teamtailorApplyUrl } from "./reader.ts";

/**
 * The Teamtailor filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/teamtailor.ts`: the candidate form lives at the
 * posting's `/applications/new` page, answers are written by control name, and a successful send replaces the
 * form with Teamtailor's thank-you copy.
 */

const teamtailorConfig: HostedFormConfig = {
  ats: "teamtailor",
  applyUrl: teamtailorApplyUrl,
  confirmation: { formSelector: TEAMTAILOR_FORM_SELECTOR },
  formSelector: TEAMTAILOR_FORM_SELECTOR,
  resume: {
    fieldName: "candidate[resume]",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Teamtailor adapter registered in `engine/src/ats/index.ts`. */
export const teamtailorAdapter = createHostedAdapter(teamtailorConfig);
