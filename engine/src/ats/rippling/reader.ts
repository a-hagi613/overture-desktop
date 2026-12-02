import type { Page } from "playwright-core";

import type { FormRead } from "../../prep/form.ts";
import type { PortalQuestion } from "../portal/html-form.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";

/**
 * The Rippling form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Rippling renders its application form client-side, so the first HTML response carries no form to read. This is
 * the one case the spec allows a browser read: prep opens the apply page and reads the rendered controls instead.
 * Ported from Overture `0f52307d:src/server/dispatch/ats/rippling.ts`, which had no HTTP reader for the same reason.
 */

/** Rippling's form renders with a stable test id; a page with a second form fails closed. */
export const RIPPLING_FORM_SELECTOR =
  "form[data-testid='rippling-application-form']";

/** What the HTTP read says: Rippling's form exists only after its JavaScript runs. */
export const RIPPLING_HTTP_READ: FormRead = {
  kind: "unavailable",
  detail: "Rippling renders its application form with JavaScript",
};

/**
 * Reads Rippling's rendered application form from the live page.
 *
 * @param page The page the driver opened at the posting's apply URL.
 * @returns The form's questions, in page order; empty when the page has no single application form.
 */
export async function readRipplingQuestions(
  page: Page,
): Promise<PortalQuestion[]> {
  return await readPortalFormQuestions(page, RIPPLING_FORM_SELECTOR);
}
