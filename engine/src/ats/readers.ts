/**
 * The form readers prep can use, keyed by family (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Greenhouse answers by board token and posting id, so its reader already ships. Every other family serves its
 * form either at the employer's posting URL or behind its own JSON API, so this module turns each family's read
 * into the `FormReader` prep calls. Rippling and Gem render the form with JavaScript, and Workday and
 * SuccessFactors serve it only inside the tenant's candidate session, so those four need the apply browser; until
 * a browser read is supplied they are not offered to prep and their jobs stay `discovered` (§7.3). A supplied
 * browser read that lands on a tenant session wall returns `sign_in_required`, so prep stops without a card and
 * without creating an account (issue #156).
 *
 * The readers are read-only: they fetch and parse a form, never fill or submit one (§2 rule 8).
 */

import type { Ats } from "@overture/shared/ats";
import type { Page } from "playwright-core";

import type { FormRead, FormReadInput, FormReader } from "../prep/form.ts";
import type { HttpSend } from "../prep/http.ts";
import { BROWSER_APPLY_URLS, BROWSER_PREPARE } from "./browser-rules.ts";
import type { PortalFormRead } from "./portal/html-form.ts";
import type { FormFetcher } from "./portal/questions.ts";

import { fetchAshbyForm } from "./ashby/reader.ts";
import { fetchBamboohrForm } from "./bamboohr/reader.ts";
import { fetchBreezyForm } from "./breezy/reader.ts";
import { applicantproReader } from "./applicantpro/reader.ts";
import { careerplugReader } from "./careerplug/reader.ts";
import { catsoneApplyUrl, catsoneReader } from "./catsone/reader.ts";
import { GEM_HTTP_READ, readGemQuestions } from "./gem/reader.ts";
import { createGreenhouseFormReader } from "./greenhouse/form-reader.ts";
import { hireologyReader } from "./hireology/reader.ts";
import { hiringthingReader } from "./hiringthing/reader.ts";
import { isolvedHireReader } from "./isolved-hire/reader.ts";
import { herpApplyUrl, readHerpFormHtml } from "./herp/reader.ts";
import { fetchJazzhrForm } from "./jazzhr/reader.ts";
import { fetchJobviteForm } from "./jobvite/reader.ts";
import { joinComApplyUrl, joinComReader } from "./join-com/reader.ts";
import { fetchLeverForm } from "./lever/reader.ts";
import {
  fetchManatalForm,
  manatalApplyUrl,
  manatalJobIdFromPage,
} from "./manatal/reader.ts";
import { onlyfyReader } from "./onlyfy/reader.ts";
import { paylocityReader } from "./paylocity/reader.ts";
import { fetchPersonioForm } from "./personio/reader.ts";
import { fetchPinpointForm } from "./pinpoint/reader.ts";
import { portalFormRead, portalQuestionsRead } from "./portal/reader.ts";
import { fetchRecruiteeForm } from "./recruitee/reader.ts";
import {
  RIPPLING_HTTP_READ,
  readRipplingQuestions,
} from "./rippling/reader.ts";
import { openApplyForm } from "./greenhouse/apply-link.ts";
import { fetchFormPage, readFormOverHttp } from "./portal/questions.ts";
import { readPortalFormQuestions } from "./portal/dom-form.ts";
import {
  fetchSmartRecruitersForm,
  readSmartRecruitersShadowQuestions,
} from "./smartrecruiters/reader.ts";
import { softgardenApplyUrl, softgardenReader } from "./softgarden/reader.ts";
import { fetchTeamtailorForm } from "./teamtailor/reader.ts";
import { fetchWorkableForm } from "./workable/reader.ts";
import {
  fetchZohoRecruitForm,
  zohoRecruitApplyFormUrl,
} from "./zoho-recruit/reader.ts";
import {
  readWorkdayBrowserForm,
  WORKDAY_FORM_NEEDS_SIGN_IN,
} from "./workday/reader.ts";
import {
  readSuccessFactorsBrowserForm,
  SUCCESSFACTORS_FORM_NEEDS_SIGN_IN,
} from "./successfactors/reader.ts";

/**
 * The four families whose form only the apply browser can see (`§7.3`, §8 step 2).
 *
 * Rippling and Gem render it with JavaScript; Workday and SuccessFactors serve it only inside the tenant's
 * candidate session. Until a browser read is supplied none of them is offered to prep, so their jobs stay
 * `discovered` (§7.3).
 */
const BROWSER_FAMILIES: ReadonlySet<Ats> = new Set<Ats>([
  "rippling",
  "gem",
  "workday",
  "successfactors",
]);

/**
 * The apply browser's read for a board whose first response carries no form (`§8` step 2).
 *
 * The executor owns the one apply browser (§4.1), so it supplies the page opener; prep only reads the rendered
 * controls and never fills or submits.
 */
export interface BrowserFormReader {
  read: (input: {
    ats: Ats;
    tenant?: string;
    url: string;
  }) => Promise<FormRead>;
}

/** How the browser read finds a family's form, for boards whose form HTTP cannot see. */
export interface BrowserFormReaderOptions {
  /** The family's one form selector; null leaves that family to its HTTP reader. */
  selectorFor?: (ats: Ats) => string | null;
  /** The family's form route when it is not the posting URL; overrides the shared rules. */
  applyUrlFor?: (ats: Ats, url: string) => string | null;
  /** The family's page action that mounts the form; overrides the shared rules. */
  prepareFor?: (ats: Ats, page: Page) => Promise<boolean | undefined>;
  /**
   * Signs in with a stored Workday/SuccessFactors account before reading (`docs/design/workday-sf-accounts.md`
   * §12.1). It never creates; returning false leaves the read to report `sign_in_required`.
   */
  signIn?: (input: {
    ats: Ats;
    tenant: string;
    page: Page;
  }) => Promise<boolean>;
}

/**
 * Builds the browser read over one page opener.
 *
 * Rippling and Gem always render their form with JavaScript and have their own reads. Any other family with a
 * selector here is read when its HTTP read says it cannot see a form (§8 step 2), which is how a guest board that
 * mounts the form after JavaScript gets a card without inventing one from an empty page.
 *
 * @param openPage Opens one page at the given URL (the apply browser's `open`).
 * @param options The family selector lookup; absent keeps the browser-only families.
 * @returns A read-only reader for the client-rendered and session-gated boards.
 */
export function createBrowserFormReader(
  openPage: (url: string) => Promise<Page>,
  options: BrowserFormReaderOptions = {},
): BrowserFormReader {
  return {
    read: async ({ ats, tenant, url }) => {
      const selector =
        ats === "rippling" || ats === "gem"
          ? null
          : (options.selectorFor?.(ats) ?? null);

      if (!BROWSER_FAMILIES.has(ats) && selector === null) {
        return {
          detail: `the browser read has no ${ats} form`,
          kind: "unavailable",
        };
      }

      if (url === "") {
        return { detail: `${ats} needs the posting URL`, kind: "unavailable" };
      }

      const target =
        options.applyUrlFor?.(ats, url) ??
        BROWSER_APPLY_URLS.get(ats)?.(url) ??
        url;

      let page: Page;

      try {
        page = await openPage(target);
      } catch {
        return {
          detail: `the ${ats} apply page could not be opened`,
          kind: "unavailable",
        };
      }

      try {
        if (options.prepareFor === undefined) {
          await BROWSER_PREPARE.get(ats)?.(page);
        } else {
          await options.prepareFor(ats, page);
        }
      } catch {
        // The form lookup below fails closed when the action did not reveal a form.
      }

      // A stored tenant account may sign in during prep; it never creates one. A refusal falls through to the
      // family's own session-wall check, so the job still stays `discovered`.
      if (
        options.signIn !== undefined &&
        BROWSER_FAMILIES.has(ats) &&
        (ats === "workday" || ats === "successfactors")
      ) {
        try {
          await options.signIn({ ats, page, tenant: tenant ?? "" });
        } catch {
          // The read below fails closed when the sign-in could not open the form.
        }
      }

      // Workday and SuccessFactors own the session-wall check, because their read has to tell a form apart
      // from the tenant asking for an account (§8 step 2; issue #156).
      if (ats === "workday") {
        return await readWorkdayBrowserForm(page);
      }

      if (ats === "successfactors") {
        return await readSuccessFactorsBrowserForm(page);
      }

      if (selector !== null) {
        const scope = await openApplyForm(page, selector);

        if (scope === null) {
          return {
            detail: `the ${ats} apply page carried no application form`,
            kind: "unavailable",
          };
        }
      }

      let questions;

      if (ats === "rippling") {
        questions = await readRipplingQuestions(page);
      } else if (ats === "gem") {
        questions = await readGemQuestions(page);
      } else if (ats === "smartrecruiters") {
        const shadow = await readSmartRecruitersShadowQuestions(page);

        questions =
          shadow.length > 0
            ? shadow
            : await readPortalFormQuestions(page, selector ?? "");
      } else {
        questions = await readPortalFormQuestions(page, selector ?? "");
      }

      return questions.length === 0
        ? {
            detail: `the ${ats} apply page carried no application form`,
            kind: "unavailable",
          }
        : portalQuestionsRead(questions, "browser");
    },
  };
}

type PortalFormReadResult = Pick<
  PortalFormRead,
  "formLoaded" | "path" | "questions"
>;

const unavailable = (ats: Ats, detail?: string): FormRead => ({
  detail: detail ?? `${ats} posted no readable application form`,
  kind: "unavailable",
});

/** The one HTTP function a family's read needs, in both shapes prep's readers use. */
interface FamilyDeps {
  fetcher: FormFetcher;
  send: HttpSend;
}

/** One family's read of a posting. */
type FamilyRead = (input: FormReadInput, deps: FamilyDeps) => Promise<FormRead>;

const postingUrl = (ats: Ats, input: FormReadInput): string | null => {
  const url = input.url ?? "";

  return url === "" ? null : url;
};

const portalRead = async (
  ats: Ats,
  fetch: (deps: FamilyDeps) => Promise<PortalFormReadResult | null>,
  deps: FamilyDeps,
): Promise<FormRead> => {
  let read: PortalFormReadResult | null;

  try {
    read = await fetch(deps);
  } catch {
    return unavailable(ats, `the ${ats} posting could not be read`);
  }

  return read === null ? unavailable(ats) : portalFormRead(read);
};

const leverRegion = (url: string | undefined): "us" | "eu" =>
  url?.includes("jobs.eu.lever.co") === true ? "eu" : "us";

/**
 * Every family whose form prep reads over HTTP, keyed by family.
 *
 * A family is present only when its reader can answer with fields: a reader that always says "needs sign-in"
 * is not wired here, so prep keeps those jobs `discovered` instead of building a card it cannot answer (§7.3).
 */
const FAMILY_READS: ReadonlyMap<Ats, FamilyRead> = new Map<Ats, FamilyRead>([
  [
    "lever",
    async (input, deps) => {
      if (input.tenant === "" || input.postingId === "") {
        return unavailable(
          "lever",
          "lever needs the board token and posting id",
        );
      }

      return await portalRead(
        "lever",
        async () =>
          await fetchLeverForm(
            {
              atsJobId: input.postingId,
              region: leverRegion(input.url),
              tenant: input.tenant,
            },
            deps.fetcher,
          ),
        deps,
      );
    },
  ],
  [
    "ashby",
    async (input, deps) => {
      if (input.tenant === "" || input.postingId === "") {
        return unavailable(
          "ashby",
          "ashby needs the board token and posting id",
        );
      }

      return await portalRead(
        "ashby",
        async () =>
          await fetchAshbyForm(
            { atsJobId: input.postingId, tenant: input.tenant },
            deps.fetcher,
          ),
        deps,
      );
    },
  ],
  [
    "workable",
    async (input, deps) => {
      const id = input.postingId;

      if (id === "") {
        return unavailable("workable", "workable needs the posting id");
      }

      return await portalRead(
        "workable",
        async () => await fetchWorkableForm({ atsJobId: id }, deps.fetcher),
        deps,
      );
    },
  ],
  [
    "smartrecruiters",
    async (input, deps) => {
      const url = postingUrl("smartrecruiters", input);

      return url === null
        ? unavailable(
            "smartrecruiters",
            "smartrecruiters needs the posting URL",
          )
        : await portalRead(
            "smartrecruiters",
            async () => await fetchSmartRecruitersForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "teamtailor",
    async (input, deps) => {
      const url = postingUrl("teamtailor", input);

      return url === null
        ? unavailable("teamtailor", "teamtailor needs the posting URL")
        : await portalRead(
            "teamtailor",
            async () => await fetchTeamtailorForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "recruitee",
    async (input, deps) => {
      const url = postingUrl("recruitee", input);

      return url === null
        ? unavailable("recruitee", "recruitee needs the posting URL")
        : await portalRead(
            "recruitee",
            async () => await fetchRecruiteeForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "personio",
    async (input, deps) => {
      const url = postingUrl("personio", input);

      return url === null
        ? unavailable("personio", "personio needs the posting URL")
        : await portalRead(
            "personio",
            async () => await fetchPersonioForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "bamboohr",
    async (input, deps) => {
      const url = postingUrl("bamboohr", input);

      return url === null
        ? unavailable("bamboohr", "bamboohr needs the posting URL")
        : await portalRead(
            "bamboohr",
            async () => await fetchBamboohrForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "breezy",
    async (input, deps) => {
      const url = postingUrl("breezy", input);

      return url === null
        ? unavailable("breezy", "breezy needs the posting URL")
        : await portalRead(
            "breezy",
            async () => await fetchBreezyForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "jazzhr",
    async (input, deps) => {
      const url = postingUrl("jazzhr", input);

      return url === null
        ? unavailable("jazzhr", "jazzhr needs the posting URL")
        : await portalRead(
            "jazzhr",
            async () => await fetchJazzhrForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "pinpoint",
    async (input, deps) => {
      const url = postingUrl("pinpoint", input);

      return url === null
        ? unavailable("pinpoint", "pinpoint needs the posting URL")
        : await portalRead(
            "pinpoint",
            async () => await fetchPinpointForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "jobvite",
    async (input, deps) => {
      const url = postingUrl("jobvite", input);

      return url === null
        ? unavailable("jobvite", "jobvite needs the posting URL")
        : await portalRead(
            "jobvite",
            async () => await fetchJobviteForm(url, deps.fetcher),
            deps,
          );
    },
  ],
  [
    "manatal",
    async (input, deps) => {
      const url = postingUrl("manatal", input);

      if (url === null) {
        return unavailable("manatal", "manatal needs the posting URL");
      }

      try {
        const target = manatalApplyUrl(url) ?? url;
        const page = await (await deps.send(target, { method: "GET" })).text();
        const jobId = manatalJobIdFromPage(page);

        return jobId === null
          ? unavailable("manatal", "the manatal page carried no job id")
          : await fetchManatalForm(deps.send, jobId);
      } catch {
        return unavailable("manatal", "the manatal posting could not be read");
      }
    },
  ],
  [
    "zoho_recruit",
    async (input, deps) => {
      const url = postingUrl("zoho_recruit", input);

      if (url === null) {
        return unavailable("zoho_recruit", "zoho needs the posting URL");
      }

      try {
        const page = await (await deps.send(url, { method: "GET" })).text();
        const webform = zohoRecruitApplyFormUrl(page, url);

        return webform === null
          ? unavailable("zoho_recruit", "the Zoho page named no webform")
          : await fetchZohoRecruitForm(deps.send, webform.url);
      } catch {
        return unavailable(
          "zoho_recruit",
          "the Zoho posting could not be read",
        );
      }
    },
  ],
  [
    "herp",
    async (input, deps) => {
      const url = postingUrl("herp", input);

      if (url === null) {
        return unavailable("herp", "herp needs the posting URL");
      }

      try {
        const target = herpApplyUrl(url) ?? url;

        const read = await readFormOverHttp(
          target,
          readHerpFormHtml,
          deps.fetcher,
        );

        return read ?? unavailable("herp");
      } catch {
        return unavailable("herp", "the herp posting could not be read");
      }
    },
  ],
]);

/**
 * The hosted boards whose first HTML response carries the form.
 *
 * Each reader exposes `fetchForm({ send, url })`; the map keeps the URL rule beside the family.
 */
const PORTAL_URL_FAMILIES: ReadonlyMap<
  Ats,
  (url: string, deps: FamilyDeps) => Promise<FormRead>
> = new Map<Ats, (url: string, deps: FamilyDeps) => Promise<FormRead>>([
  [
    "careerplug",
    async (url, deps) =>
      await careerplugReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "hireology",
    async (url, deps) =>
      await hireologyReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "softgarden",
    async (url, deps) =>
      await softgardenReader.fetchForm({
        send: deps.send,
        url: softgardenApplyUrl(url) ?? url,
      }),
  ],
  [
    "join_com",
    async (url, deps) =>
      await joinComReader.fetchForm({
        send: deps.send,
        url: joinComApplyUrl(url) ?? url,
      }),
  ],
  [
    "hiringthing",
    async (url, deps) =>
      await hiringthingReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "paylocity",
    async (url, deps) =>
      await paylocityReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "isolved_hire",
    async (url, deps) =>
      await isolvedHireReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "applicantpro",
    async (url, deps) =>
      await applicantproReader.fetchForm({ send: deps.send, url }),
  ],
  [
    "catsone",
    async (url, deps) =>
      await catsoneReader.fetchForm({
        send: deps.send,
        url: catsoneApplyUrl(url) ?? url,
      }),
  ],
  [
    "onlyfy",
    async (url, deps) => await onlyfyReader.fetchForm({ send: deps.send, url }),
  ],
]);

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
 * Adapts the response-shaped send a few readers take onto the body-shaped fetcher prep uses.
 *
 * @param fetcher The body-shaped HTTP function prep was given.
 * @returns A `fetch`-shaped function over the same transport.
 */
const sendFrom =
  (fetcher: FormFetcher): HttpSend =>
  async (url, init) => {
    const response = await fetcher(url, init);

    return new Response(response.body, { status: response.status });
  };

/**
 * Builds the reader prep uses for every family the engine can read today.
 *
 * One reader serves the whole prep pass, so a caller never owns a family list: `supports` is what decides
 * whether a stored job becomes a card (`§7.3`).
 *
 * @param options The HTTP function, the browser read and the Greenhouse reader.
 * @returns A reader over Greenhouse and every family whose form HTTP can read.
 */
export function createEngineFormReaders(
  options: EngineFormReaderOptions = {},
): FormReader {
  const fetcher = options.fetcher ?? fetchFormPage;
  const greenhouse = options.greenhouse ?? createGreenhouseFormReader();
  const browser = options.browser ?? null;
  const deps: FamilyDeps = { fetcher, send: sendFrom(fetcher) };

  return {
    read: async (request) => {
      const { ats } = request;

      if (ats === undefined || ats === "greenhouse") {
        return await greenhouse.read(request);
      }

      const portal = PORTAL_URL_FAMILIES.get(ats);

      if (portal !== undefined) {
        const url = postingUrl(ats, request);

        if (url === null) {
          return unavailable(ats, `${ats} needs the posting URL`);
        }

        try {
          const read = await portal(url, deps);

          if (read.kind === "unavailable" && browser !== null) {
            return await browser.read({ ats, tenant: request.tenant, url });
          }

          return read;
        } catch {
          return unavailable(ats, `the ${ats} posting could not be read`);
        }
      }

      const familyRead = FAMILY_READS.get(ats);

      if (familyRead !== undefined) {
        const read = await familyRead(request, deps);

        if (read.kind === "unavailable" && browser !== null) {
          return await browser.read({
            ats,
            tenant: request.tenant,
            url: request.url ?? "",
          });
        }

        return read;
      }

      if (browser !== null && BROWSER_FAMILIES.has(ats)) {
        return await browser.read({
          ats,
          tenant: request.tenant,
          url: request.url ?? "",
        });
      }

      if (ats === "rippling") {
        return RIPPLING_HTTP_READ;
      }

      if (ats === "gem") {
        return GEM_HTTP_READ;
      }

      if (ats === "workday") {
        return {
          detail: WORKDAY_FORM_NEEDS_SIGN_IN,
          kind: "unavailable",
        };
      }

      if (ats === "successfactors") {
        return {
          detail: SUCCESSFACTORS_FORM_NEEDS_SIGN_IN,
          kind: "unavailable",
        };
      }

      return {
        detail: `the engine has no ${ats} form reader yet`,
        kind: "unavailable",
      };
    },
    supports: (ats) =>
      ats === "greenhouse" ||
      PORTAL_URL_FAMILIES.has(ats) ||
      FAMILY_READS.has(ats) ||
      (browser !== null && BROWSER_FAMILIES.has(ats)),
  };
}
