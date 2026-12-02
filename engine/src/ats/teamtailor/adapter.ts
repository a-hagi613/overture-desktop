import type { PortalAdapterConfig } from "../portal/adapter.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { norm } from "../greenhouse/forms/engine.ts";
import { TEAMTAILOR_FORM_SELECTOR, teamtailorApplyUrl } from "./reader.ts";

/**
 * The Teamtailor filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/teamtailor.ts`: the candidate form lives at the
 * posting's `/applications/new` page, answers are written by control name, and a successful send replaces the
 * form with Teamtailor's thank-you copy.
 */

const RESUMES = [
  'input[name="candidate[resume_remote_url]"]',
  'input[name="candidate[file_remote_url]"]',
] as const;

const teamtailorConfig: PortalAdapterConfig = {
  ats: "teamtailor",
  applyUrl: teamtailorApplyUrl,
  formSelector: TEAMTAILOR_FORM_SELECTOR,
  resume: {
    fieldName: "candidate[resume]",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

const base = createPortalAdapter(teamtailorConfig);

/**
 * Whether the board's own resume slot now holds an uploaded file.
 *
 * Teamtailor's Dropzone clears the file input once the upload lands and writes the stored URL into the hidden
 * `candidate[resume_remote_url]` control, so the shared diff (which reads `input.files`) cannot see the file.
 *
 * @param page The page the fill ran on.
 * @returns True when the board recorded a resume URL.
 */
async function boardHasResume(page: Parameters<typeof base.verify>[0]) {
  const values = await Promise.all(
    RESUMES.map(
      async (selector) =>
        await page
          .locator(selector)
          .first()
          .inputValue()
          .catch(() => ""),
    ),
  );

  return values.some((value) => norm(value) !== "");
}

/** The Teamtailor adapter registered in `engine/src/ats/index.ts`. */
export const teamtailorAdapter = {
  ...base,
  verify: async (
    page: Parameters<typeof base.verify>[0],
    plan: Parameters<typeof base.verify>[1],
  ) => {
    const verdict = await base.verify(page, plan);

    if (plan.resume === null || !(await boardHasResume(page))) {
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
