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

  const candidates = scope.root.locator(
    "button[type='submit'], input[type='submit'], button",
  );

  const indices = await candidates.evaluateAll((elements) =>
    elements.flatMap((element, index) => {
      const value = element.getAttribute("value");
      const content = element.textContent;

      const text = (value ?? content).replaceAll(/\s+/gu, " ").trim();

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

      return visible && !disabled && /\b(?<verb>submit|apply)\b/iu.test(text)
        ? [index]
        : [];
    }),
  );

  if (indices.length !== 1) {
    return null;
  }

  return candidates.nth(indices[0] ?? 0);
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
