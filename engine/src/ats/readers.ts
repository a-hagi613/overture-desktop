/**
 * The form readers prep can use, keyed by family (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Greenhouse answers by board token and posting id, so its reader already ships. Every bundle B family serves
 * its form at the employer's posting URL instead, so this module turns each family's own URL read into the
 * `FormReader` prep calls. Rippling and Gem render the form with JavaScript, so their read needs the apply
 * browser; until a browser read is supplied they are not offered to prep and their jobs stay `discovered`
 * (§7.3), exactly like any other family whose milestone has not shipped.
 *
 * The readers are read-only: they fetch and parse a form, never fill or submit one (§2 rule 8).
 */

import type { Ats } from "@overture/shared/ats";
import type { Page } from "playwright-core";

import type { FormRead, FormReader } from "../prep/form.ts";
import type { SignedPortalFormRead } from "./portal/html-form.ts";
import type { FormFetcher } from "./portal/questions.ts";

import { fetchBamboohrForm } from "./bamboohr/reader.ts";
import { fetchBreezyForm } from "./breezy/reader.ts";
import { GEM_HTTP_READ, readGemQuestions } from "./gem/reader.ts";
import { createGreenhouseFormReader } from "./greenhouse/form-reader.ts";
import { fetchJazzhrForm } from "./jazzhr/reader.ts";
import { fetchJobviteForm } from "./jobvite/reader.ts";
import { fetchPinpointForm } from "./pinpoint/reader.ts";
import { fetchFormPage } from "./portal/questions.ts";
import { portalFormRead, portalQuestionsRead } from "./portal/reader.ts";
import {
  RIPPLING_HTTP_READ,
  readRipplingQuestions,
} from "./rippling/reader.ts";

/** A family whose form is read from the employer's posting URL. */
interface UrlFamilyReader {
  ats: Ats;
  /** The family's own read of its posting URL. */
  fetch: (
    url: string,
    fetcher: FormFetcher,
  ) => Promise<SignedPortalFormRead | null>;
}

/** The bundle B boards whose form the first HTTP response or its own JSON already carries. */
const URL_FAMILIES: readonly UrlFamilyReader[] = [
  { ats: "bamboohr", fetch: fetchBamboohrForm },
  { ats: "breezy", fetch: fetchBreezyForm },
  { ats: "jazzhr", fetch: fetchJazzhrForm },
  { ats: "pinpoint", fetch: fetchPinpointForm },
  { ats: "jobvite", fetch: fetchJobviteForm },
];

/** The two boards whose form exists only after JavaScript runs, so only a browser read can see it. */
const BROWSER_FAMILIES: ReadonlySet<Ats> = new Set<Ats>(["rippling", "gem"]);

/**
 * The apply browser's read for a board whose first response carries no form (`§8` step 2).
 *
 * The executor owns the one apply browser (§4.1), so it supplies the page opener; prep only reads the rendered
 * controls and never fills or submits.
 */
export interface BrowserFormReader {
  read: (input: { ats: Ats; url: string }) => Promise<FormRead>;
}

/**
 * Builds the browser read over one page opener.
 *
 * @param openPage Opens one page at the given URL (the apply browser's `open`).
 * @returns A read-only reader for the client-rendered boards.
 */
export function createBrowserFormReader(
  openPage: (url: string) => Promise<Page>,
): BrowserFormReader {
  return {
    read: async ({ ats, url }) => {
      if (ats !== "rippling" && ats !== "gem") {
        return {
          detail: `the browser read has no ${ats} form`,
          kind: "unavailable",
        };
      }

      if (url === "") {
        return { detail: `${ats} needs the posting URL`, kind: "unavailable" };
      }

      let page: Page;

      try {
        page = await openPage(url);
      } catch {
        return {
          detail: `the ${ats} apply page could not be opened`,
          kind: "unavailable",
        };
      }

      const questions =
        ats === "rippling"
          ? await readRipplingQuestions(page)
          : await readGemQuestions(page);

      return questions.length === 0
        ? {
            detail: `the ${ats} apply page carried no application form`,
            kind: "unavailable",
          }
        : portalQuestionsRead(questions, "browser");
    },
  };
}

/**
 * Turns one family's URL read into the planner's reader.
 *
 * @param family The family and its own posting-URL read.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns A reader that reports what the posting URL carried, never an empty form.
 */
function createUrlFormReader(
  family: UrlFamilyReader,
  fetcher: FormFetcher,
): FormReader {
  return {
    read: async (request) => {
      const url = request.url ?? "";

      if (url === "") {
        return {
          detail: `${family.ats} needs the posting URL to read its form`,
          kind: "unavailable",
        };
      }

      let read: SignedPortalFormRead | null;

      try {
        read = await family.fetch(url, fetcher);
      } catch {
        return {
          detail: `the ${family.ats} posting could not be read`,
          kind: "unavailable",
        };
      }

      return read === null
        ? {
            detail: `the ${family.ats} posting carried no readable application form`,
            kind: "unavailable",
          }
        : portalFormRead(read);
    },
  };
}

/** What the engine's reader needs; every port is injectable for tests. */
export interface EngineFormReaderOptions {
  /** The HTTP function the URL reads use; defaults to the live board fetch. */
  fetcher?: FormFetcher | undefined;
  /** The apply browser's read; absent leaves the two client-rendered boards unread. */
  browser?: BrowserFormReader | null | undefined;
  /** The Greenhouse reader; defaults to the live questions API. */
  greenhouse?: FormReader | undefined;
}

/**
 * Builds the reader prep uses for every family the engine can read today.
 *
 * One reader serves the whole prep pass, so a caller never owns a family list: `supports` is what decides
 * whether a stored job becomes a card (`§7.3`).
 *
 * @param options The HTTP function, the browser read and the Greenhouse reader.
 * @returns A reader over Greenhouse and the families whose form is addressed by the posting URL.
 */
export function createEngineFormReaders(
  options: EngineFormReaderOptions = {},
): FormReader {
  const fetcher = options.fetcher ?? fetchFormPage;
  const greenhouse = options.greenhouse ?? createGreenhouseFormReader();
  const browser = options.browser ?? null;

  const urlReaders = new Map<Ats, FormReader>(
    URL_FAMILIES.map((family) => [
      family.ats,
      createUrlFormReader(family, fetcher),
    ]),
  );

  return {
    read: async (request) => {
      const { ats } = request;

      if (ats === undefined || ats === "greenhouse") {
        return await greenhouse.read(request);
      }

      const urlReader = urlReaders.get(ats);

      if (urlReader !== undefined) {
        return await urlReader.read(request);
      }

      if (browser !== null && BROWSER_FAMILIES.has(ats)) {
        return await browser.read({ ats, url: request.url ?? "" });
      }

      if (ats === "rippling") {
        return RIPPLING_HTTP_READ;
      }

      if (ats === "gem") {
        return GEM_HTTP_READ;
      }

      return {
        detail: `the engine has no ${ats} form reader yet`,
        kind: "unavailable",
      };
    },
    supports: (ats) =>
      ats === "greenhouse" ||
      urlReaders.has(ats) ||
      (browser !== null && BROWSER_FAMILIES.has(ats)),
  };
}
