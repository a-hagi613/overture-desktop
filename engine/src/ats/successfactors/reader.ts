/**
 * The SuccessFactors HTTP reader (`docs/SPEC.md` §8 steps 1–2, §7.3).
 *
 * A SuccessFactors career site publishes each posting as schema.org `JobPosting` JSON-LD (the same block search
 * engines read), so the reader gets the title, employer, place, description and closing date without a browser
 * and without guessing at markup. A posting whose `validThrough` has passed is closed.
 *
 * The application form itself is not in that payload: SuccessFactors renders it after the candidate registers
 * on the tenant, so `createSuccessFactorsFormReader` answers `unavailable` for the form and prep does its
 * browser read. An unreadable form is never treated as an empty one, and no field is invented here.
 */

import { z } from "zod";

import type { FormRead, FormReader } from "../../prep/form.ts";
import { assertPublicPostingUrl } from "../fetch-guard.ts";

/** One posting, read from its JSON-LD block. */
export interface SuccessFactorsJob {
  title: string;
  company: string | null;
  /** The one place the posting names, or null when it names none. */
  location: string | null;
  datePosted: string | null;
  validThrough: string | null;
  employmentType: string | null;
  /** The posting body, still HTML as the career site serves it. */
  description: string;
}

const jsonLdJobSchema = z.object({
  "@type": z.union([z.string(), z.array(z.string())]).nullish(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  datePosted: z.string().nullish(),
  validThrough: z.string().nullish(),
  employmentType: z.union([z.string(), z.array(z.string())]).nullish(),
  hiringOrganization: z.object({ name: z.string().nullish() }).nullish(),
  jobLocation: z
    .union([
      z.object({
        address: z
          .object({
            addressLocality: z.string().nullish(),
            addressRegion: z.string().nullish(),
            addressCountry: z.string().nullish(),
          })
          .nullish(),
      }),
      z.array(z.object({ address: z.unknown().nullish() })),
    ])
    .nullish(),
});

type JsonLdJob = z.output<typeof jsonLdJobSchema>;

const JSON_LD_BLOCK =
  /<script[^>]*type=["']application\/ld\+json["'][^>]*>(?<body>[\s\S]*?)<\/script>/giu;

const isJobPosting = (job: JsonLdJob) => {
  const types = Array.isArray(job["@type"]) ? job["@type"] : [job["@type"]];

  return types.some((type) => type === "JobPosting");
};

const postalAddressSchema = z
  .object({
    addressCountry: z.string().nullish(),
    addressLocality: z.string().nullish(),
    addressRegion: z.string().nullish(),
  })
  .nullish();

const placeOf = (job: JsonLdJob): string | null => {
  const [first] = Array.isArray(job.jobLocation)
    ? job.jobLocation
    : [job.jobLocation];

  const address = postalAddressSchema.parse(first?.address ?? null);

  if (address === null || address === undefined) {
    return null;
  }

  const parts = [
    address.addressLocality,
    address.addressRegion,
    address.addressCountry,
  ].filter((part): part is string => part !== null && part !== undefined);

  return parts.length === 0 ? null : parts.join(", ");
};

const employmentTypeOf = (job: JsonLdJob): string | null => {
  const raw = job.employmentType;

  if (raw === undefined || raw === null) {
    return null;
  }

  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
};

/**
 * Reads the `JobPosting` block out of a career-site page.
 *
 * @param html The posting page as the career site served it.
 * @returns The posting, or null when the page carries no JobPosting block.
 */
export function parseSuccessFactorsJobPage(
  html: string,
): SuccessFactorsJob | null {
  for (const match of html.matchAll(JSON_LD_BLOCK)) {
    const body = match.groups?.["body"];

    if (body === undefined) {
      continue;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }

    const candidates = Array.isArray(parsed) ? parsed : [parsed];

    for (const candidate of candidates) {
      const job = jsonLdJobSchema.safeParse(candidate);

      if (job.success && isJobPosting(job.data)) {
        return {
          company: job.data.hiringOrganization?.name ?? null,
          datePosted: job.data.datePosted ?? null,
          description: job.data.description ?? "",
          employmentType: employmentTypeOf(job.data),
          location: placeOf(job.data),
          title: job.data.title ?? "",
          validThrough: job.data.validThrough ?? null,
        };
      }
    }
  }

  return null;
}

/**
 * Whether a posting still takes applications at a moment in time.
 *
 * @param job The parsed posting.
 * @param nowIso The moment to judge, as an ISO timestamp.
 * @returns False only when `validThrough` is a date that has passed.
 */
export function successFactorsStillOpen(
  job: SuccessFactorsJob,
  nowIso: string,
) {
  if (job.validThrough === null) {
    return true;
  }

  const closes = Date.parse(job.validThrough);
  const now = Date.parse(nowIso);

  if (Number.isNaN(closes) || Number.isNaN(now)) {
    return true;
  }

  return closes >= now;
}

/** Reads a page as text, or reports the status that stopped it. */
export type SuccessFactorsFetcher = (
  url: string,
) => Promise<{ status: number; html: string | null }>;

const defaultFetcher: SuccessFactorsFetcher = async (url) => {
  assertPublicPostingUrl(url);

  const response = await fetch(url, { headers: { accept: "text/html" } });

  if (!response.ok) {
    return { html: null, status: response.status };
  }

  return { html: await response.text(), status: response.status };
};

/**
 * Fetches one posting page.
 *
 * @param url The posting URL.
 * @param fetcher The HTTP reader; tests pass a fixture-backed one.
 * @returns The posting, or null when the page is gone or carries no JobPosting block.
 */
export async function fetchSuccessFactorsJob(
  url: string,
  fetcher: SuccessFactorsFetcher = defaultFetcher,
): Promise<SuccessFactorsJob | null> {
  const response = await fetcher(url);

  if (response.status === 404 || response.status === 410) {
    return null;
  }

  if (response.status !== 200 || response.html === null) {
    throw new Error(
      `SuccessFactors posting request failed with ${String(response.status)}`,
    );
  }

  return parseSuccessFactorsJobPage(response.html);
}

/** The reason the posting page cannot stand in for the live form, in one line for Health. */
export const SUCCESSFACTORS_FORM_NEEDS_SIGN_IN =
  "the SuccessFactors posting page carries the job, not the application form, which the tenant renders after the candidate registers";

/**
 * The SuccessFactors form reader.
 *
 * Like Workday, SuccessFactors builds its application form after the tenant's registration step and serves it
 * only inside that session. The reader therefore reports `unavailable` with that reason, so prep performs its
 * browser read instead of planning against an empty form.
 *
 * @returns The reader prep calls for a SuccessFactors posting.
 */
export function createSuccessFactorsFormReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve<FormRead>({
        detail: SUCCESSFACTORS_FORM_NEEDS_SIGN_IN,
        kind: "unavailable",
      }),
  };
}
