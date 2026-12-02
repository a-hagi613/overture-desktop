/**
 * Workday's two URL shapes: the posting a person sees and the CXS API that serves it (`docs/SPEC.md` §7.3, §8).
 *
 * A Workday tenant lives on `<tenant>.wd<shard>.myworkdayjobs.com` (some tenants drop the shard) and serves
 * every posting as `/[<locale>/]<site>/job/<path…>`. The same posting's JSON lives under
 * `/wday/cxs/<tenant>/<site>/job/<path…>`, which is what the reader fetches before any browser opens.
 */

/** The board part of a Workday URL: the origin, the tenant and the career site. */
export interface WorkdayBoard {
  /** `https://tenant.wd5.myworkdayjobs.com`. */
  origin: string;
  /** `tenant`, the first host label; also the first CXS path segment. */
  tenant: string;
  /** The career site, for example `Sample_Careers` or `External`. */
  site: string;
}

/** One posting on a board, with the job path its CXS URL carries. */
export interface WorkdayPostingRef extends WorkdayBoard {
  /** Everything after `/job/`, for example `Toronto-ON/Sample-Feature-Analyst_JR-000123`. */
  jobPath: string;
}

const WORKDAY_HOST =
  /^(?<tenant>[a-z0-9][a-z0-9-]*)\.(?:wd(?<shard>\d+)\.)?myworkdayjobs\.com$/iu;

/** A locale segment such as `en-US`; a career site never looks like this, so it is safe to skip. */
const LOCALE_SEGMENT = /^[a-z]{2}-[A-Za-z]{2}$/u;

/** Workday serves postings under `/job/`, and some external boards under `/details/`. */
const POSTING_SEGMENT = /^(?:job|details)$/u;

const decodedSegments = (pathname: string) =>
  pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment));

/**
 * Reads the board, site and job path out of a Workday posting URL.
 *
 * @param raw The URL FreeHire returned or the driver was handed.
 * @returns The posting reference, or null for a URL that is not one Workday posting.
 */
export function parseWorkdayPostingUrl(raw: string): WorkdayPostingRef | null {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }

  const host = WORKDAY_HOST.exec(url.hostname);
  const tenant = host?.groups?.["tenant"];

  if (tenant === undefined) {
    return null;
  }

  const segments = decodedSegments(url.pathname);
  const [first] = segments;

  const withoutLocale =
    first !== undefined && LOCALE_SEGMENT.test(first)
      ? segments.slice(1)
      : segments;

  const [site, marker] = withoutLocale;

  if (
    site === undefined ||
    marker === undefined ||
    !POSTING_SEGMENT.test(marker)
  ) {
    return null;
  }

  const jobPath = withoutLocale.slice(2).join("/");

  if (jobPath === "") {
    return null;
  }

  return { jobPath, origin: url.origin, site, tenant };
}

const encoded = (value: string) =>
  value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

/**
 * Builds the CXS URL for one posting.
 *
 * @param target The parsed posting reference.
 * @returns The JSON endpoint the reader fetches.
 */
export function workdayCxsJobUrl(target: WorkdayPostingRef) {
  const tenant = encodeURIComponent(target.tenant);
  const site = encodeURIComponent(target.site);

  return `${target.origin}/wday/cxs/${tenant}/${site}/job/${encoded(target.jobPath)}`;
}

/**
 * Builds the CXS board-listing URL (`POST` with facets, one page of postings).
 *
 * @param board The board.
 * @returns The JSON endpoint for the board's job list.
 */
export function workdayCxsJobsUrl(board: WorkdayBoard) {
  const tenant = encodeURIComponent(board.tenant);
  const site = encodeURIComponent(board.site);

  return `${board.origin}/wday/cxs/${tenant}/${site}/jobs`;
}
