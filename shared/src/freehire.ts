/**
 * FreeHire's job record, and the small readers the engine and the UI share (`docs/SPEC.md` §7.1).
 *
 * Ported from Overture `0f52307d:src/shared/freehire.ts`. The wire format is FreeHire's own; the source map and
 * filter live in `ats.ts`, because both packages already depend on it. A field FreeHire left out stays `null` —
 * nothing here guesses a work mode, a place or an employer.
 */

import { z } from "zod";

/** The work formats FreeHire publishes. A blank or unknown value is not one of them. */
export const FREEHIRE_WORK_MODES = ["remote", "hybrid", "onsite"] as const;

export type FreehireWorkMode = (typeof FREEHIRE_WORK_MODES)[number];

/** The seniorities FreeHire publishes. */
export const FREEHIRE_SENIORITIES = [
  "intern",
  "junior",
  "middle",
  "senior",
  "lead",
  "staff",
  "principal",
  "c_level",
] as const;

export type FreehireSeniority = (typeof FREEHIRE_SENIORITIES)[number];

const stringListSchema = z.array(z.string()).nullable().optional();

const enrichmentSchema = z
  .object({
    category: z.string().nullable().optional(),
    seniority: z.string().nullable().optional(),
    employment_type: z.string().nullable().optional(),
    experience_years_min: z.number().nullable().optional(),
    salary_min: z.number().nullable().optional(),
    salary_max: z.number().nullable().optional(),
    salary_currency: z.string().nullable().optional(),
    salary_period: z.string().nullable().optional(),
    visa_sponsorship: z.boolean().nullable().optional(),
  })
  .loose();

const realitySchema = z
  .object({
    class: z.string().nullable().optional(),
    age_days: z.number().nullable().optional(),
    repost_count: z.number().nullable().optional(),
    fake_freshness: z.boolean().nullable().optional(),
  })
  .loose();

/**
 * One search or detail row exactly as FreeHire sends it. Unknown keys are kept, so a new FreeHire field never fails
 * a poll; every field the engine reads is listed so a rename is a type error rather than a silent `undefined`.
 */
export const FreehireJobPayloadSchema = z
  .object({
    public_slug: z.string().min(1),
    source: z.string().min(1),
    external_id: z.string(),
    title: z.string(),
    company: z.string(),
    company_slug: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    apply_url: z.string().nullable().optional(),
    location: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    countries: stringListSchema,
    regions: stringListSchema,
    metros: stringListSchema,
    cities: stringListSchema,
    work_mode: z.string().nullable().optional(),
    skills: stringListSchema,
    posted_at: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
    closed_at: z.string().nullable().optional(),
    enrichment: enrichmentSchema.nullable().optional(),
    reality: realitySchema.nullable().optional(),
  })
  .loose();

export type FreehireJobPayload = z.input<typeof FreehireJobPayloadSchema>;

/** FreeHire's enrichment block, normalised so every key exists. */
export interface FreehireEnrichment {
  category: string | null;
  seniority: string | null;
  employment_type: string | null;
  experience_years_min: number | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
  visa_sponsorship: boolean | null;
}

/** FreeHire's freshness block, normalised so every key exists. */
export interface FreehireReality {
  class: string | null;
  age_days: number | null;
  repost_count: number | null;
  fake_freshness: boolean | null;
}

/**
 * One FreeHire posting with every optional field resolved to `null`. This is the record the engine stores, so no
 * reader has to tell "missing" from "empty" again.
 */
export interface FreehireJobRecord {
  public_slug: string;
  source: string;
  external_id: string;
  title: string;
  company: string;
  company_slug: string | null;
  url: string | null;
  apply_url: string | null;
  location: string | null;
  description: string | null;
  countries: readonly string[] | null;
  regions: readonly string[] | null;
  metros: readonly string[] | null;
  cities: readonly string[] | null;
  work_mode: FreehireWorkMode | null;
  skills: readonly string[] | null;
  posted_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  closed_at: string | null;
  enrichment: FreehireEnrichment | null;
  reality: FreehireReality | null;
}

/**
 * Resolves a parsed payload's missing fields to `null` in one place, so the record type has no optional keys.
 * @param raw The payload a search, a detail read or a fixture produced.
 * @returns The normalised record.
 */
export function normaliseFreehireJob(
  raw: FreehireJobPayload,
): FreehireJobRecord {
  const enrichment = raw.enrichment ?? null;
  const reality = raw.reality ?? null;

  return {
    apply_url: raw.apply_url ?? null,
    cities: raw.cities ?? null,
    closed_at: raw.closed_at ?? null,
    company: raw.company,
    company_slug: raw.company_slug ?? null,
    countries: raw.countries ?? null,
    created_at: raw.created_at ?? null,
    description: raw.description ?? null,
    enrichment:
      enrichment === null
        ? null
        : {
            category: enrichment.category ?? null,
            employment_type: enrichment.employment_type ?? null,
            experience_years_min: enrichment.experience_years_min ?? null,
            salary_currency: enrichment.salary_currency ?? null,
            salary_max: enrichment.salary_max ?? null,
            salary_min: enrichment.salary_min ?? null,
            salary_period: enrichment.salary_period ?? null,
            seniority: enrichment.seniority ?? null,
            visa_sponsorship: enrichment.visa_sponsorship ?? null,
          },
    external_id: raw.external_id,
    location: raw.location ?? null,
    metros: raw.metros ?? null,
    posted_at: raw.posted_at ?? null,
    public_slug: raw.public_slug,
    reality:
      reality === null
        ? null
        : {
            age_days: reality.age_days ?? null,
            class: reality.class ?? null,
            fake_freshness: reality.fake_freshness ?? null,
            repost_count: reality.repost_count ?? null,
          },
    regions: raw.regions ?? null,
    skills: raw.skills ?? null,
    source: raw.source,
    title: raw.title,
    updated_at: raw.updated_at ?? null,
    url: raw.url ?? null,
    work_mode: freehireWorkMode(raw.work_mode),
  };
}

/**
 * The board token FreeHire packs before the colon of `external_id`; an adapter needs the employer's real board.
 * @param externalId FreeHire's `<board>:<job id>` id.
 * @returns The board token, or an empty string when FreeHire sent no colon.
 */
export function boardTokenOf(externalId: string): string {
  const split = externalId.indexOf(":");

  return split === -1 ? "" : externalId.slice(0, split);
}

/**
 * The employer's own job id from FreeHire's `external_id`.
 * @param externalId FreeHire's `<board>:<job id>` id.
 * @returns The id after the colon, or the whole value when FreeHire sent no colon.
 */
export function atsJobIdOf(externalId: string): string {
  const split = externalId.indexOf(":");

  return split === -1 ? externalId : externalId.slice(split + 1);
}

/**
 * A FreeHire work mode, or null when the field is blank or holds a value this app does not know. Work mode is never
 * guessed: FreeHire leaves it out on most postings, and matching treats null as "not stated".
 * @param value The raw `work_mode` from FreeHire.
 * @returns The known mode, or null.
 */
export function freehireWorkMode(
  value: string | null | undefined,
): FreehireWorkMode | null {
  if (value === "remote" || value === "hybrid" || value === "onsite") {
    return value;
  }

  return null;
}

/**
 * Epoch milliseconds for a FreeHire timestamp.
 * @param value An ISO timestamp, or null/blank.
 * @returns The epoch milliseconds, or null when the value is missing or invalid.
 */
export function timestampOf(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") {
    return null;
  }

  const parsed = Date.parse(value);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * FreeHire's own stable key for a posting: its public slug, unique across the catalogue.
 * @param job A FreeHire record.
 * @returns The public slug.
 */
export function freehireJobId(
  job: Pick<FreehireJobRecord, "public_slug">,
): string {
  return job.public_slug;
}
