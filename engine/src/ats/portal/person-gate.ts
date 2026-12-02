/**
 * A gate only the person can pass, read from the live apply page (`docs/SPEC.md` §2, §6, §8 step 2, §10.5).
 *
 * Some employers put email authentication, a one-time code or an identity check in front of the application form.
 * The engine never creates an account, enters an email code or verifies an identity. The family names the copy
 * that proves the gate, the read reports it, and submit keeps the page open for Live view instead of calling the
 * page a broken form.
 */

import type { Page } from "playwright-core";

import type { AdapterPersonGate } from "../index.ts";

/** How one family recognises its person-only gate. */
export interface PersonGateRule {
  /** Copy the board prints on the gate page. It never matches the application form itself. */
  pattern: RegExp;
  /** The `needs_you` reason the gate reports. */
  reason: AdapterPersonGate["reason"];
  /** Value-free copy naming the gate. */
  detail: string;
  /** How long a client-rendered gate may take to appear; defaults to 5 seconds. */
  waitMs?: number;
}

const DEFAULT_GATE_WAIT_MS = 5000;

/**
 * The visible page text, trimmed so a huge posting does not have to be copied whole.
 *
 * @param page The page to read.
 * @returns The body text, capped at 200,000 characters.
 */
async function visibleText(page: Page): Promise<string> {
  return await page
    .locator("body")
    .textContent()
    .then((text) => (text ?? "").slice(0, 200_000))
    .catch(() => "");
}

/**
 * Looks for one family's person-only gate on the open page.
 *
 * A gate that the board renders after JavaScript may not be in the first text read, so the read also waits, for a
 * bounded time, until the page shows it.
 *
 * @param page The live apply page the driver opened.
 * @param rule The family's gate copy and reason.
 * @returns The gate, or null when the page is not showing it.
 */
export async function readPersonGate(
  page: Page,
  rule: PersonGateRule,
): Promise<AdapterPersonGate | null> {
  const matched = async () => rule.pattern.test(await visibleText(page));

  if (!(await matched())) {
    try {
      await page.waitForFunction(
        (source: string) =>
          new RegExp(source, "iu").test(
            document.body.textContent.slice(0, 200_000),
          ),
        rule.pattern.source,
        { timeout: rule.waitMs ?? DEFAULT_GATE_WAIT_MS },
      );
    } catch {
      return null;
    }
  }

  return (await matched())
    ? { detail: rule.detail, reason: rule.reason }
    : null;
}
