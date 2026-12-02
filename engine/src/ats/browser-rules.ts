/**
 * The browser-only step a family needs before its application form (`docs/SPEC.md` §8 step 2).
 *
 * A family whose first HTTP response has no form is read in the apply browser. Some of those boards serve the form
 * on a different route than the posting URL, and HiringThing mounts it only after its apply button is pressed.
 * Keeping the rules here lets every caller (the engine and the fill-only rehearsal) get the same open step.
 */

import type { Ats } from "@overture/shared/ats";
import type { Page } from "playwright-core";

import { openHiringthingForm } from "./hiringthing/reader.ts";
import { onlyfyApplyUrl } from "./onlyfy/reader.ts";
import { paylocityApplyUrl } from "./paylocity/reader.ts";
import { openSmartRecruitersForm } from "./smartrecruiters/reader.ts";
import { softgardenApplyUrl } from "./softgarden/reader.ts";

/** Families whose form is on a route other than the posting URL, and that route's rule. */
export const BROWSER_APPLY_URLS: ReadonlyMap<
  Ats,
  (url: string) => string | null
> = new Map<Ats, (url: string) => string | null>([
  ["softgarden", softgardenApplyUrl],
  ["onlyfy", onlyfyApplyUrl],
  ["paylocity", paylocityApplyUrl],
]);

/** Families whose form only appears after a page action, and the action that opens it. */
export const BROWSER_PREPARE: ReadonlyMap<
  Ats,
  (page: Page) => Promise<boolean | undefined>
> = new Map<Ats, (page: Page) => Promise<boolean | undefined>>([
  ["hiringthing", openHiringthingForm],
  ["smartrecruiters", openSmartRecruitersForm],
]);
