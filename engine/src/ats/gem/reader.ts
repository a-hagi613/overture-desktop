import type { Page } from "playwright-core";

import type { FormRead } from "../../prep/form.ts";
import type { PortalDomReadOptions } from "../portal/dom-form.ts";
import type { PortalQuestion } from "../portal/html-form.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";

/**
 * The Gem form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Gem renders a job page, and the guest application opens in a modal when the person chooses "Apply without
 * saving". The modal's fields carry no name or id: their labels are spans inside each field wrapper, and the
 * required marker is an asterisk in the label. This is the one case the spec allows a browser read, so prep opens
 * the page, opens the modal and reads the rendered controls. Ported from Overture
 * `0f52307d:src/server/dispatch/ats/gem.ts`, re-recorded from the current live form.
 */

/** Gem's one application form (its modal); a page with a second one fails closed. */
export const GEM_FORM_SELECTOR = "div[class*='formContainer-']";

/** Where Gem's rendered field label sits, for controls without a name or id. */
export const GEM_DOM_READ: PortalDomReadOptions = {
  fieldBox: {
    label: "span[class*='bodyImportant-']",
    wrapper: "div[class*='flex-']",
  },
};

/** The control that opens Gem's guest application without creating an account. */
export const GEM_APPLY_WITHOUT_SAVING = "Apply without saving";

/** What the HTTP read says: Gem's form exists only after its JavaScript runs. */
export const GEM_HTTP_READ: FormRead = {
  kind: "unavailable",
  detail: "Gem renders its application form with JavaScript",
};

/** How long a live Gem job page may take to hydrate its "Apply without saving" affordance. */
export const GEM_HYDRATION_TIMEOUT_MS = 15_000;

/**
 * Waits until the hydrated job page shows either the application form or the guest-apply control.
 *
 * A live Gem posting is a React page whose content arrives after `domcontentloaded`; reading it at that instant
 * sees an empty body and would report no form. The wait is bounded, and a page that never hydrates still fails
 * closed.
 *
 * @param page The page the driver opened at the posting URL.
 */
async function waitForGemHydration(page: Page): Promise<void> {
  await page
    .waitForFunction(
      ({ buttonText, formSelector }) => {
        if (document.querySelector(formSelector) !== null) {
          return true;
        }

        return [...document.querySelectorAll("button")].some(
          (element) => element.textContent.trim() === buttonText,
        );
      },
      { buttonText: GEM_APPLY_WITHOUT_SAVING, formSelector: GEM_FORM_SELECTOR },
      { timeout: GEM_HYDRATION_TIMEOUT_MS },
    )
    .catch(() => undefined);
}

/**
 * Opens Gem's application modal when the page shows the job rather than the form.
 *
 * @param page The page the driver opened at the posting URL.
 * @returns True when the form is on the page (already open, or opened here).
 */
export async function openGemForm(page: Page): Promise<boolean> {
  const form = page.locator(GEM_FORM_SELECTOR).first();

  if ((await form.count()) > 0 && (await form.isVisible())) {
    return true;
  }

  await waitForGemHydration(page);

  if ((await form.count()) > 0 && (await form.isVisible())) {
    return true;
  }

  const button = page
    .getByText(GEM_APPLY_WITHOUT_SAVING, { exact: true })
    .first();

  if ((await button.count()) === 0) {
    return false;
  }

  await button.click().catch(() => undefined);

  try {
    await form.waitFor({ state: "visible", timeout: GEM_HYDRATION_TIMEOUT_MS });
  } catch {
    return false;
  }

  return true;
}

/**
 * Reads Gem's rendered application form from the live page.
 *
 * @param page The page the driver opened at the posting URL.
 * @returns The form's questions, in page order; empty when the page has no single application form.
 */
export async function readGemQuestions(page: Page): Promise<PortalQuestion[]> {
  if (!(await openGemForm(page))) {
    return [];
  }

  return await readPortalFormQuestions(page, GEM_FORM_SELECTOR, GEM_DOM_READ);
}
