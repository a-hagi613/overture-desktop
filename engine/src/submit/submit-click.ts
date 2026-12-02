/**
 * The executor's own Submit click (`docs/SPEC.md` §10.2, §10.4).
 *
 * The adapter never clicks the board's Submit button; the executor does, and only after the pre-submit diff and
 * the quota claim are both satisfied. The click is human-shaped (scrolled into view, then a short jittered pause)
 * and it fails closed: a page with zero or several matching submit controls returns null and nothing is clicked.
 */

import type { Locator, Page } from "playwright-core";

import { naturalPause } from "../browser/humanize.ts";
import { openForm } from "../ats/greenhouse/forms/engine.ts";

/**
 * Finds the one visible, enabled submit control inside the application form.
 *
 * A board may render its Submit button outside the form element and associate it with the `form` attribute
 * (BambooHR does), so the search covers both controls contained in the form and controls whose form owner is
 * the form. A page with none or several matching controls returns null.
 *
 * @param page The page after the fill.
 * @param formSelector The family's form selector.
 * @returns The control, or null when none or several match.
 */
export async function findSubmitControl(
  page: Page,
  formSelector: string,
): Promise<Locator | null> {
  const scope = await openForm(page, formSelector);

  if (scope === null) {
    return null;
  }

  // SAFETY: the callback runs in the page and only touches DOM APIs; the selector is the family's own constant.
  const index = await scope.root.evaluate((root: Element, selector: string) => {
    const candidates = [...root.ownerDocument.querySelectorAll(selector)];

    const matches = candidates.flatMap((element, candidateIndex) => {
      const isSubmitInput =
        element instanceof HTMLInputElement && element.type === "submit";

      const isButton = element.tagName.toLowerCase() === "button";

      if (!isSubmitInput && !isButton) {
        return [];
      }

      const ownedByForm =
        element instanceof HTMLButtonElement ||
        element instanceof HTMLInputElement
          ? element.form === root
          : false;

      if (!root.contains(element) && !ownedByForm) {
        return [];
      }

      const raw =
        element instanceof HTMLInputElement
          ? element.value
          : element.textContent;

      const text = raw.replaceAll(/\s+/gu, " ").trim();

      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();

      const visible =
        bounds.width > 0 &&
        bounds.height > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none";

      const disabled =
        element.hasAttribute("disabled") ||
        element.getAttribute("aria-disabled") === "true";

      return visible && !disabled && /\b(?:submit|apply)\b/iu.test(text)
        ? [candidateIndex]
        : [];
    });

    return matches;
  }, "button, input[type='submit']");

  if (index.length !== 1) {
    return null;
  }

  return page.locator("button, input[type='submit']").nth(index[0] ?? 0);
}

/**
 * Clicks the one submit control after scrolling it into view and pausing.
 * @param page The page after the fill.
 * @param formSelector The family's form selector.
 * @returns True when exactly one control was clicked; false means nothing was clicked.
 */
export async function clickSubmit(
  page: Page,
  formSelector: string,
): Promise<boolean> {
  const control = await findSubmitControl(page, formSelector);

  if (control === null) {
    return false;
  }

  await control.scrollIntoViewIfNeeded();
  await naturalPause(page);
  await control.click();

  return true;
}

/**
 * Takes the dossier screenshots with every input, textarea and select masked, so no answer value or file name
 * appears in the image (`§10.7`, `§16`).
 * @param page The page to capture.
 * @returns The JPEG bytes, or null when the page could not be captured.
 */
export async function captureMaskedScreenshot(
  page: Page,
): Promise<Uint8Array | null> {
  try {
    const masked = await page.screenshot({
      fullPage: false,
      mask: [page.locator("input, textarea, select")],
      maskColor: "#1f1f1f",
      type: "jpeg",
      quality: 70,
    });

    return new Uint8Array(masked);
  } catch {
    return null;
  }
}
