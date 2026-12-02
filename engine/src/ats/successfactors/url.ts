/**
 * SuccessFactors' two posting URL shapes (`docs/SPEC.md` §7.3, §8).
 *
 * SAP SuccessFactors serves each employer's career site in one of two ways: the classic recruiting page
 * (`/career?company=<company>&career_job_req_id=<id>`) or a Career Site Builder page
 * (`/job/<slug>/<id>/`). Both name one requisition; the requisition id is what identifies the posting, so the
 * same job found on either URL resolves to one identity.
 */

/** One SuccessFactors posting. */
export interface SuccessFactorsPostingRef {
  /** `https://careers.sampleco.com` or `https://sampleco.successfactors.eu`. */
  origin: string;
  /** The career site's company key: the `company` query value, or the host the page is served from. */
  company: string;
  /** The requisition id (`career_job_req_id`, or the id in a Career Site Builder path). */
  jobReqId: string;
}

/** A requisition id is numeric, sometimes with a version suffix (`12345-1`). */
const JOB_REQ_ID = /^\d+(?:-\d+)?$/u;

/**
 * Reads the posting reference out of a SuccessFactors URL.
 *
 * @param raw The URL FreeHire returned or the driver was handed.
 * @returns The reference, or null for a URL that does not name one requisition.
 */
export function parseSuccessFactorsPostingUrl(
  raw: string,
): SuccessFactorsPostingRef | null {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }

  const queryId = url.searchParams.get("career_job_req_id");

  if (queryId !== null && JOB_REQ_ID.test(queryId)) {
    const company = url.searchParams.get("company");

    return {
      company: company === null || company === "" ? url.hostname : company,
      jobReqId: queryId,
      origin: url.origin,
    };
  }

  const segments = url.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment));

  const [marker] = segments;

  if (marker !== "job") {
    return null;
  }

  const last = segments.at(-1);

  if (last === undefined || !JOB_REQ_ID.test(last)) {
    return null;
  }

  return { company: url.hostname, jobReqId: last, origin: url.origin };
}

/**
 * Builds the classic recruiting URL for one requisition.
 *
 * @param input The career site origin, its company key and the requisition id.
 * @returns The posting URL a person opens.
 */
export function successFactorsJobUrl(input: {
  origin: string;
  company: string;
  jobReqId: string;
}) {
  const query = new URLSearchParams({
    career_job_req_id: input.jobReqId,
    company: input.company,
  });

  return `${input.origin}/career?${query.toString()}`;
}
