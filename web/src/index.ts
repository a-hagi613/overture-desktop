/**
 * `@overture/web` — the desktop UI, the phone PWA and the landing and download pages (§19).
 *
 * P6 and P7 fill this package in. Until then this module only proves the workspace resolves `@overture/shared`.
 */

import type { TodaySummary } from "@overture/shared";

export const WEB_PACKAGE = "P6";

/** What the Home screen renders; aliased so the UI never duplicates the contract. */
export type HomeNumbers = TodaySummary;
