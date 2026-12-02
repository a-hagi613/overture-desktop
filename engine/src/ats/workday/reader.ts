/**
 * The Workday CXS reader (`docs/SPEC.md` §8 step 1–2, §7.3).
 *
 * CXS is the JSON the Workday career site itself uses: one endpoint lists a board's postings
 * (`/wday/cxs/<tenant>/<site>/jobs`) and one serves a posting (`…/job/<path>`). Both are public, so prep can
 * re-check a posting is live and read its description without opening a browser.
 *
 * CXS does **not** publish the application form. Workday builds it after the candidate signs in to the
 * tenant's account-registration flow, so `readWorkdayForm` answers `unavailable` with that reason and prep
 * falls back to its browser read (§8 step 2: "browser read only if HTTP cannot see it"). Nothing here invents
 * fields, and an unreadable form is never treated as an empty one.
 */

import { z } from "zod";

import type { Page } from "playwright-core";

import type { FormRead, FormReader } from "../../prep/form.ts";

import { parseJsonValue } from "../greenhouse/reader.ts";
import type { JsonValue } from "../greenhouse/reader.ts";
import { pinnedFetchText } from "../pinned-fetch.ts";
import {
  readPortalFormQuestions,
  RENDERED_FORM_APPEAR_MS,
} from "../portal/dom-form.ts";
import { portalQuestionsRead } from "../portal/reader.ts";
import { workdayCxsJobUrl, workdayCxsJobsUrl } from "./url.ts";
import type { WorkdayBoard, WorkdayPostingRef } from "./url.ts";

/** One posting on a board list. */
export interface WorkdayJobSummary {
  title: string;
  /** The posting's path on the board, for example `Toronto-ON/Sample-Feature-Analyst_JR-000123`. */
  externalPath: string | null;
  /** The board's own display string, for example `Toronto, ON`. */
  locationsText: string | null;
  /** Workday's relative age string, for example `Posted 3 Days Ago`. */
  postedOn: string | null;
  /** The requisition id Workday puts in the bullet list, for example `JR-000123`. */
  requisitionId: string | null;
}

/** One posting with its description. */
export interface WorkdayJob extends WorkdayJobSummary {
  /** The posting body, still HTML as Workday serves it. */
  description: string;
  /** The canonical apply URL Workday prints, when the payload carries one. */
  externalUrl: string | null;
  /** Workday's ISO start date, when the posting names one. */
  startDate: string | null;
  additionalLocations: string[];
  country: string | null;
  timeType: string | null;
  /** False when Workday itself says the posting no longer takes applications. */
  canApply: boolean;
}

/** Reads a response as JSON without flattening a board error into a schema failure. */
export type WorkdayFetcher = (
  url: string,
  init?: { method?: string; body?: string },
) => Promise<{ status: number; json: JsonValue | null }>;

const boardJobSchema = z.object({
  title: z.string().nullish(),
  externalPath: z.string().nullish(),
  locationsText: z.string().nullish(),
  postedOn: z.string().nullish(),
  bulletFields: z.array(z.string()).nullish(),
});

const boardResponseSchema = z.object({
  total: z.number().nullish(),
  jobPostings: z.array(boardJobSchema).nullish(),
});

const jobResponseSchema = z.object({
  jobPostingInfo: z
    .object({
      title: z.string().nullish(),
      jobDescription: z.string().nullish(),
      location: z.string().nullish(),
      additionalLocations: z.array(z.string()).nullish(),
      postedOn: z.string().nullish(),
      startDate: z.string().nullish(),
      endDate: z.string().nullish(),
      jobRequisitionId: z.string().nullish(),
      externalUrl: z.string().nullish(),
      canApply: z.boolean().nullish(),
      timeType: z.string().nullish(),
      country: z.object({ descriptor: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

/** One page of a board listing. */
export interface WorkdayBoardPage {
  /** The board's total count, which may be larger than the page. */
  total: number;
  jobs: WorkdayJobSummary[];
}

const summaryOf = (
  raw: z.output<typeof boardJobSchema>,
): WorkdayJobSummary => ({
  externalPath: raw.externalPath ?? null,
  locationsText: raw.locationsText ?? null,
  postedOn: raw.postedOn ?? null,
  requisitionId: (raw.bulletFields ?? [])[0] ?? null,
  title: raw.title ?? "",
});

/**
 * Parses one page of a board listing.
 *
 * @param payload The JSON body `POST /wday/cxs/<tenant>/<site>/jobs` returned.
 * @returns The page's total and postings, in the board's order.
 */
export function parseWorkdayBoard(payload: JsonValue): WorkdayBoardPage {
  const parsed = boardResponseSchema.parse(payload);
  const jobs = (parsed.jobPostings ?? []).map((raw) => summaryOf(raw));

  return { jobs, total: parsed.total ?? jobs.length };
}

/**
 * Parses one posting.
 *
 * @param payload The JSON body `GET /wday/cxs/<tenant>/<site>/job/<path>` returned.
 * @returns The posting, with its HTML description and liveness flag.
 */
export function parseWorkdayJob(payload: JsonValue): WorkdayJob {
  const info = jobResponseSchema.parse(payload).jobPostingInfo;

  if (info === null || info === undefined) {
    throw new Error("the Workday job payload carries no job posting");
  }

  return {
    additionalLocations: info.additionalLocations ?? [],
    canApply: info.canApply !== false,
    country: info.country?.descriptor ?? null,
    description: info.jobDescription ?? "",
    externalPath: null,
    externalUrl: info.externalUrl ?? null,
    locationsText: info.location ?? null,
    postedOn: info.postedOn ?? null,
    requisitionId: info.jobRequisitionId ?? null,
    startDate: info.startDate ?? null,
    timeType: info.timeType ?? null,
    title: info.title ?? "",
  };
}

const defaultFetcher: WorkdayFetcher = async (url, init) => {
  const headers =
    init?.body === undefined
      ? { accept: "application/json" }
      : { accept: "application/json", "content-type": "application/json" };

  const answer = await pinnedFetchText(url, {
    body: init?.body,
    headers,
    method: init?.method === "POST" ? "POST" : "GET",
  });

  if (answer.status !== 200) {
    return { json: null, status: answer.status };
  }

  return {
    json: parseJsonValue(answer.body),
    status: answer.status,
  };
};

/**
 * Fetches one board page, newest first.
 *
 * @param board The board to list.
 * @param fetcher The HTTP reader; tests pass a fixture-backed one.
 * @param page Zero-based page number.
 * @returns The page, or null when Workday answered 404.
 */
export async function fetchWorkdayBoard(
  board: WorkdayBoard,
  fetcher: WorkdayFetcher = defaultFetcher,
  page = 0,
): Promise<WorkdayBoardPage | null> {
  const response = await fetcher(workdayCxsJobsUrl(board), {
    body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: page * 20 }),
    method: "POST",
  });

  if (response.status === 404) {
    return null;
  }

  if (response.status !== 200 || response.json === null) {
    throw new Error(
      `Workday board request failed with ${String(response.status)}`,
    );
  }

  return parseWorkdayBoard(response.json);
}

/**
 * Fetches one posting.
 *
 * @param target The posting's board and job path.
 * @param fetcher The HTTP reader; tests pass a fixture-backed one.
 * @returns The posting, or null when the posting is gone.
 */
export async function fetchWorkdayJob(
  target: WorkdayPostingRef,
  fetcher: WorkdayFetcher = defaultFetcher,
): Promise<WorkdayJob | null> {
  const response = await fetcher(workdayCxsJobUrl(target));

  if (response.status === 404) {
    return null;
  }

  if (response.status !== 200 || response.json === null) {
    throw new Error(
      `Workday job request failed with ${String(response.status)}`,
    );
  }

  return parseWorkdayJob(response.json);
}

/** The reason the CXS payload cannot stand in for the live form, in one line for Health. */
export const WORKDAY_FORM_NEEDS_SIGN_IN =
  "the Workday CXS payload carries the posting, not the application form, which Workday renders after the candidate signs in";

/**
 * The one container a Workday application step lives in. Kept beside the read so a tenant's session wall and the
 * filled step are recognised from the same selector.
 */
export const WORKDAY_FORM_SELECTOR = '[data-automation-id="applyFlowPage"]';

/** The create-account step Workday's own account flow uses; its presence means the form is behind a session. */
const WORKDAY_SESSION_MARKERS = '[data-automation-id="createAccountPage"]';

/** URL paths a tenant's sign-in or create-account step uses. */
const WORKDAY_SESSION_PATH = /\/(?:login|register|signin|createaccount)\/?$/iu;

/**
 * Whether the page is the tenant's sign-in or create-account step rather than an application step.
 *
 * @param page The page the driver opened.
 * @returns True when Workday is asking the candidate for a session.
 */
async function isWorkdaySessionPage(page: Page): Promise<boolean> {
  try {
    if (WORKDAY_SESSION_PATH.test(new URL(page.url()).pathname)) {
      return true;
    }
  } catch {
    // about:blank or an opaque URL cannot be a tenant step; the markers still decide.
  }

  return (await page.locator(WORKDAY_SESSION_MARKERS).count()) > 0;
}

/** The reason prep stops at a tenant's session wall, in one line for the timeline. */
export const WORKDAY_FORM_NEEDS_SESSION =
  "the Workday tenant serves the application step only inside the candidate's session";

/**
 * Reads Workday's rendered application step in the apply browser (`§8` step 2), or stops at the session wall.
 *
 * Workday builds the form after the tenant's account step, so a page without the apply step is the tenant asking
 * for a session. Prep never creates that account here: it reports `sign_in_required` and leaves the job alone
 * (issue #156). A step that is present but carries no labelled control fails closed instead of becoming an empty
 * form.
 *
 * @param page The page the driver opened at the posting's apply URL.
 * @returns The step's questions, or the reason it cannot be read without a session.
 */
export async function readWorkdayBrowserForm(page: Page): Promise<FormRead> {
  // A tenant renders each step client-side, so give it the same bounded wait as any rendered form before
  // deciding that the page is the session wall rather than the step.
  await page
    .locator(WORKDAY_FORM_SELECTOR)
    .first()
    .waitFor({ state: "visible", timeout: RENDERED_FORM_APPEAR_MS })
    .catch(() => undefined);

  const forms = page.locator(WORKDAY_FORM_SELECTOR);
  const count = await forms.count();

  if (count > 1) {
    return {
      detail: "the Workday page carried more than one application step",
      kind: "unavailable",
    };
  }

  if (count === 0) {
    return {
      detail: (await isWorkdaySessionPage(page))
        ? "the Workday tenant asks the candidate to sign in before it shows the application step"
        : WORKDAY_FORM_NEEDS_SESSION,
      kind: "sign_in_required",
    };
  }

  const questions = await readPortalFormQuestions(page, WORKDAY_FORM_SELECTOR);

  return questions.length === 0
    ? {
        detail: "the Workday application step carried no labelled control",
        kind: "unavailable",
      }
    : portalQuestionsRead(questions, "browser");
}

/**
 * The Workday form reader.
 *
 * Workday never publishes its application questions over plain HTTP: the form is built after the tenant's
 * account step, behind the same session the browser holds. The reader therefore reports `unavailable` with
 * that reason and prep performs its browser read; it never returns an empty form.
 *
 * @returns The reader prep calls for a Workday posting.
 */
export function createWorkdayFormReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve<FormRead>({
        detail: WORKDAY_FORM_NEEDS_SIGN_IN,
        kind: "unavailable",
      }),
  };
}
