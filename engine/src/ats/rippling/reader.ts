import type { Page } from "playwright-core";

import type { FormRead } from "../../prep/form.ts";
import type { PortalDomReadOptions } from "../portal/dom-form.ts";
import type { PortalQuestion } from "../portal/html-form.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";

/**
 * The Rippling form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Rippling renders its application form client-side on the posting's `/apply` route, so the first HTML response
 * carries no form to read. This is the one case the spec allows a browser read: prep opens the apply page and reads
 * the rendered controls instead. Ported from Overture `0f52307d:src/server/dispatch/ats/rippling.ts`, re-recorded
 * from the current live form: one React `<form>` whose controls carry `data-testid` names, whose labels are spans
 * referenced by `aria-labelledby`, and whose uploads have no name or id.
 */

/** Rippling's one application form on its `/apply` route; a page with a second form fails closed. */
export const RIPPLING_FORM_SELECTOR = "form:has([data-testid^='input-'])";

/** Where Rippling's rendered field label sits, for controls without a name or id. */
export const RIPPLING_DOM_READ: PortalDomReadOptions = {
  fieldBox: {
    label: "span[id$='-label']",
    wrapper: "[data-testid='field']",
  },
};

/** What the HTTP read says: Rippling's form exists only after its JavaScript runs. */
export const RIPPLING_HTTP_READ: FormRead = {
  kind: "unavailable",
  detail: "Rippling renders its application form with JavaScript",
};

/**
 * The route that carries Rippling's application form.
 *
 * A search result links the posting's job page; the one form lives one segment below it, and a URL already on the
 * apply route stays there. Nothing else on the host is rewritten.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Rippling job page.
 */
export function ripplingApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const path = parsed.pathname.replace(/\/+$/u, "");

  if (!/^\/[^/]+\/jobs\/[^/]+(?:\/apply)?$/u.test(path)) {
    return null;
  }

  return `${parsed.origin}${path.endsWith("/apply") ? path : `${path}/apply`}`;
}

/**
 * Reads Rippling's rendered application form from the live page.
 *
 * A page opened at the posting's job page is walked to its apply route first, and the read waits for the form the
 * board renders after hydration.
 *
 * @param page The page the driver opened at the posting or apply URL.
 * @returns The form's questions, in page order; empty when the page has no single application form.
 */
export async function readRipplingQuestions(
  page: Page,
): Promise<PortalQuestion[]> {
  if ((await page.locator(RIPPLING_FORM_SELECTOR).count()) === 0) {
    const target = ripplingApplyUrl(page.url());

    if (target !== null && target !== page.url()) {
      await page.goto(target, { waitUntil: "domcontentloaded" });
    }
  }

  await page
    .locator(RIPPLING_FORM_SELECTOR)
    .first()
    .waitFor({ state: "visible", timeout: 15_000 })
    .catch(() => undefined);

  return await readPortalFormQuestions(
    page,
    RIPPLING_FORM_SELECTOR,
    RIPPLING_DOM_READ,
  );
}
