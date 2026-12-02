import type { Page } from "playwright-core";

import { createPortalHtmlReader } from "../portal/reader.ts";

/**
 * HiringThing's form reader (`docs/SPEC.md` §8 step 2).
 *
 * A live posting is a marketing page with an "Apply for this position" button; React mounts the application form
 * only after the click. The form's own id is the anchor, and a page with a second form (the job-alert form) fails
 * closed. Prep reads it in the apply browser after the button is pressed.
 */

/** The one HiringThing application form; the job-alert form never matches it. */
export const HIRINGTHING_FORM_SELECTOR = "form#job-application-form";

/** HiringThing's HTTP form read, keyed by its own path. */
export const hiringthingReader = createPortalHtmlReader({
  path: "hiringthing",
});

/**
 * Presses HiringThing's apply button so React mounts the form.
 *
 * The button only exists on the posting page and the form is inserted on the same page, so this is a click and a
 * bounded wait, never a navigation to another host.
 *
 * @param page The posting page the apply browser opened.
 * @returns True when the form is visible; false leaves the fill to fail closed.
 */
export async function openHiringthingForm(page: Page) {
  const button = page
    .getByRole("button", { name: /apply for this position/iu })
    .first();

  if ((await button.count()) > 0) {
    await button.click({ timeout: 5000 }).catch(() => undefined);
  }

  try {
    await page
      .locator(HIRINGTHING_FORM_SELECTOR)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });

    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a HiringThing apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readHiringthingFormHtml = hiringthingReader.readHtml;
