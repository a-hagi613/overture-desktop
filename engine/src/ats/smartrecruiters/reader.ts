import type { Page } from "playwright-core";

import type { FormFetcher } from "../portal/questions.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";
import { readPortalFormHtml } from "../portal/html-form.ts";
import { readFormOverHttp } from "../portal/questions.ts";

/**
 * SmartRecruiters' form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/smartrecruiters.ts`: the hosted apply page renders
 * one application form, anchored by `#application-form` or the `data-testid` oneclick layout. The page is
 * server-rendered, so prep reads it over plain HTTP; the browser reader is the fallback.
 */

export const SMART_RECRUITERS_FORM_SELECTOR =
  "form#application-form, form[data-testid='application-form']";

/**
 * Parses a SmartRecruiters apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The form read, or null when the page has no application form.
 */
export async function readSmartRecruitersFormHtml(rawHtml: string) {
  const read = await readPortalFormHtml(rawHtml, {
    path: "smartrecruiters_html",
  });

  return read.formLoaded ? read : null;
}

/**
 * Reads a SmartRecruiters posting's form over HTTP.
 *
 * @param applyUrl The apply page URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchSmartRecruitersForm(
  applyUrl: string,
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readSmartRecruitersFormHtml>>> {
  return await readFormOverHttp(
    applyUrl,
    async (body) => await readSmartRecruitersFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: reads SmartRecruiters' rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readSmartRecruitersQuestions(page: Page) {
  return await readPortalFormQuestions(page, SMART_RECRUITERS_FORM_SELECTOR);
}
