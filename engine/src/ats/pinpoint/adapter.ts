import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { PINPOINT_FORM_SELECTOR, pinpointApplyUrl } from "./reader.ts";

/**
 * The Pinpoint adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/pinpoint.ts`. Pinpoint serves the posting at
 * `/postings/{uuid}` and the application form at its `/applications/new` page; the form root is the one
 * application form there, and a page with two form roots fails closed. Reading the form over HTTP happens in
 * `reader.ts`; the rest comes from the shared hosted-form adapter.
 */

export { PINPOINT_FORM_SELECTOR, pinpointApplyUrl } from "./reader.ts";

const base = createPortalAdapter({
  applyUrl: pinpointApplyUrl,
  ats: "pinpoint",
  formSelector: PINPOINT_FORM_SELECTOR,
  resume: {
    fieldName: "application_form[application][cv]",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
});

/** The Pinpoint adapter registered in `engine/src/ats/index.ts`. */
export const pinpointAdapter: AtsAdapter = {
  ...base,
  verify: async (page, plan) => {
    const verdict = await base.verify(page, plan);

    if (plan.resume === null) {
      return verdict;
    }

    // Pinpoint uploads the resume directly and clears the file input; the board's own preview then carries the
    // approved filename. Seeing it proves the upload landed, so the file slot is not missing.
    const shown = await page
      .locator("body")
      .textContent()
      .then((text) => (text ?? "").includes(plan.resume?.filename ?? ""))
      .catch(() => false);

    if (!shown) {
      return verdict;
    }

    const problems = verdict.problems.filter(
      (problem) =>
        !(
          problem.fieldType === "file" &&
          (problem.kind === "field_missing" ||
            problem.kind === "file_mismatch" ||
            problem.kind === "unexpected_required")
        ),
    );

    return {
      ...verdict,
      outcome: problems.length === 0 ? ("ok" as const) : verdict.outcome,
      problems,
    };
  },
};
