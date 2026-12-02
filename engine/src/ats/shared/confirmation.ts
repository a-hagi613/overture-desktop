import type { Page } from "playwright-core";

import {
  CONFIRMATION_SOURCES,
  CONFIRMATION_WAIT_MS,
} from "../greenhouse/forms/engine.ts";

/**
 * The confirmation signal each family watches for after Submit (`docs/SPEC.md` §10.2).
 *
 * A board confirms either by moving the posting to a known path (Lever's `/thanks`) or by replacing the form
 * with thank-you copy (every other bundle-A board). Both are watched in the page itself: nothing leaves it.
 */
export interface ConfirmationSignal {
  /** The one application form selector; a page that still shows it is not confirmed. */
  formSelector: string;
  /** A path suffix on the posting URL that alone confirms the application. */
  path?: string | null | undefined;
  /** The board's own confirmation copy, when the shared English list does not fit. */
  sources?: readonly string[] | undefined;
}

/**
 * Waits for a family's confirmation signal.
 *
 * @param page The page after the submit click.
 * @param signal The family's confirmation signal.
 * @returns True when the board confirmed the application.
 */
export async function waitForConfirmation(
  page: Page,
  signal: ConfirmationSignal,
): Promise<boolean> {
  const sources = signal.sources ?? CONFIRMATION_SOURCES;

  try {
    await page.waitForFunction(
      (input: {
        formSelector: string;
        path: string | null;
        sources: readonly string[];
      }) =>
        (input.path !== null &&
          globalThis.location.pathname.endsWith(input.path)) ||
        (document.querySelector(input.formSelector) === null &&
          input.sources.some((source) =>
            new RegExp(source, "iu").test(document.body.textContent),
          )),
      { formSelector: signal.formSelector, path: signal.path ?? null, sources },
      { timeout: CONFIRMATION_WAIT_MS },
    );
  } catch {
    return false;
  }

  return true;
}
