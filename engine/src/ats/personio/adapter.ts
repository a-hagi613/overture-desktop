import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

import {
  PERSONIO_CONFIRMATION,
  PERSONIO_FORM_SELECTOR,
  personioApplyUrl,
} from "./reader.ts";

/**
 * The Personio filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/personio.ts`: the one form is identified by its
 * `documents.*` upload controls, the resume is uploaded before the text fields so Personio's parser cannot
 * wipe them, and a successful send replaces the form with Personio's thank-you copy.
 */

const personioConfig: HostedFormConfig = {
  ats: "personio",
  applyUrl: personioApplyUrl,
  confirmation: {
    formSelector: PERSONIO_FORM_SELECTOR,
    sources: PERSONIO_CONFIRMATION,
  },
  formSelector: PERSONIO_FORM_SELECTOR,
  resume: {
    fieldName: "documents.cv",
    label: "Resume",
    pattern: /documents\.|resume|cv/iu,
  },
  resumeOrder: "first",
};

/** The Personio adapter registered in `engine/src/ats/index.ts`. */
export const personioAdapter = createHostedAdapter(personioConfig);
