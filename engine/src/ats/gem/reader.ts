import type { Page } from "playwright-core";

import type { FormRead } from "../../prep/form.ts";
import type { PortalQuestion } from "../portal/html-form.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";

/**
 * The Gem form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Gem renders its guest application form client-side, so the first HTML response carries no form to read. This is
 * the one case the spec allows a browser read: prep opens the apply page and reads the rendered controls instead.
 * Ported from Overture `0f52307d:src/server/dispatch/ats/gem.ts`, which had no HTTP reader for the same reason.
 */

/** Gem renders its guest application form as one hosted form; a page with a second form fails closed. */
export const GEM_FORM_SELECTOR = "form#gem-application-form";

/** What the HTTP read says: Gem's form exists only after its JavaScript runs. */
export const GEM_HTTP_READ: FormRead = {
  kind: "unavailable",
  detail: "Gem renders its application form with JavaScript",
};

/**
 * Reads Gem's rendered application form from the live page.
 *
 * @param page The page the driver opened at the posting's apply URL.
 * @returns The form's questions, in page order; empty when the page has no single application form.
 */
export async function readGemQuestions(page: Page): Promise<PortalQuestion[]> {
  return await readPortalFormQuestions(page, GEM_FORM_SELECTOR);
}
