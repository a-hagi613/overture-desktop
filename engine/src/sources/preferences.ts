/**
 * From a saved search profile to the FreeHire request (`docs/SPEC.md` §7.0 step 4, §7.1).
 *
 * A profile is the person's own choice: the roles they picked and the places they will work. Nothing is added here —
 * no default country, no default category, no work-mode filter. Roles become FreeHire categories and title words;
 * places become geography facets that widen each other; an excluded employer is dropped before its link costs a
 * request.
 */

import type { FreehireJobRecord } from "@overture/shared/freehire";
import { roleTargetsOf } from "@overture/shared/freehire-roles";
import type { PlaceSearchFacets } from "@overture/shared/places";
import { parsePlaceId, placeSearchFacets } from "@overture/shared/places";

import { jobMatchesPlaces } from "./job-places.ts";
import type { JobSearchQuery, JobSource } from "./source.ts";

/** The `search_profiles` row (`SPEC` §14.1). */
export interface SearchProfile {
  id: string;
  /** Saved role targets: FreeHire category ids, taxonomy role ids or names, or free text. */
  titles: readonly string[];
  /** Saved canonical place ids. */
  places: readonly string[];
  /** Employers this profile never wants; the current employer is always written into this list. */
  excludedEmployers?: readonly string[] | undefined;
  /** How many days the first run reaches back. */
  backfillDays: number;
  active: boolean;
}

/** The default first-run reach: one week (`SPEC` §7.1). */
export const DEFAULT_BACKFILL_DAYS = 7;

/** One profile's search, read once so the request and the counters agree. */
export interface SearchPreferences {
  categories: readonly string[];
  titleWords: readonly string[];
  geography: PlaceSearchFacets;
  /** The profile's canonical place ids; the widened pull is narrowed to these after the fetch. */
  placeIds: readonly string[];
  excludedEmployers: readonly string[];
  backfillDays: number;
}

/**
 * Reads a saved profile as the search it means.
 * @param profile The saved profile row.
 * @param excludedEmployers Employers the person excluded: their current employer is always in this list.
 * @returns The categories, title words, geography and exclusions.
 */
export function preferencesFor(
  profile: SearchProfile,
  excludedEmployers: readonly string[] = [],
): SearchPreferences {
  const roles = roleTargetsOf(profile.titles);

  return {
    backfillDays: Math.max(1, profile.backfillDays),
    categories: roles.categories,
    excludedEmployers: [
      ...(profile.excludedEmployers ?? []),
      ...excludedEmployers,
    ],
    geography: placeSearchFacets(profile.places),
    placeIds: profile.places,
    titleWords: roles.titleWords,
  };
}

/**
 * The query one profile sends. Work mode is deliberately absent: it is a preference the matcher reads, never a
 * filter that narrows the request, because FreeHire leaves it blank on most postings.
 * @param preferences The profile's search.
 * @returns The FreeHire search query.
 */
export function searchQueryFor(preferences: SearchPreferences): JobSearchQuery {
  return {
    categories: preferences.categories,
    cities: preferences.geography.cities,
    countries: preferences.geography.countries,
    keywords: preferences.titleWords,
    metros: preferences.geography.metros,
    regions: preferences.geography.regions,
  };
}

/**
 * Folds an employer name or slug to the form an exclusion list compares.
 * @param value A company name, a company slug or a domain.
 * @returns Lower-case letters and digits only.
 */
export function normaliseEmployer(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "");
}

/**
 * The exclusion set one list of employers means.
 * @param employers Company names, slugs or domains.
 * @returns The folded values.
 */
export function excludedEmployerSet(
  employers: readonly string[],
): ReadonlySet<string> {
  const folded = new Set<string>();

  for (const employer of employers) {
    const value = normaliseEmployer(employer);

    if (value !== "") {
      folded.add(value);
    }
  }

  return folded;
}

/**
 * Whether a posting is from an employer the profile excludes.
 * @param job The FreeHire record.
 * @param excluded The folded exclusion set.
 * @returns True when the company slug or name matches an exclusion.
 */
export function isExcludedEmployer(
  job: Pick<FreehireJobRecord, "company" | "company_slug">,
  excluded: ReadonlySet<string>,
): boolean {
  if (excluded.size === 0) {
    return false;
  }

  const slug =
    job.company_slug === null ? "" : normaliseEmployer(job.company_slug);

  const name = normaliseEmployer(job.company);

  return (slug !== "" && excluded.has(slug)) || excluded.has(name);
}

/**
 * Whether every saved place is an explicit remote scope.
 *
 * A remote place is a filter of its own: a person who saved only `Remote · US` is not asking for onsite US jobs. A
 * mixed list (a city plus a remote scope) keeps both, so the work-mode facet stays out.
 * @param placeIds The profile's canonical place ids.
 * @returns True when there is at least one saved place and all of them are remote scopes.
 */
export function isRemoteOnly(placeIds: readonly string[]): boolean {
  return (
    placeIds.length > 0 &&
    placeIds.every(
      (id) => parsePlaceId(id)?.kind.startsWith("remote_") === true,
    )
  );
}

/**
 * The live count onboarding shows for one profile (`SPEC` §7.0 step 4).
 *
 * It is the same query the poll sends, read as FreeHire's `meta.total`, so the number a person sees is the number of
 * postings the first search will actually walk. A remote-only profile also asks for `work_mode=remote`: the exact
 * place match would drop onsite postings anyway, and counting them would overstate the queue by an order of
 * magnitude (`Remote · US` was 20,755 with onsite included and 244 remote).
 * @param source The job source.
 * @param preferences The profile's search.
 * @returns The total, and any facet FreeHire ignored so the UI can say the count is broader than asked.
 */
export async function liveMatchCount(
  source: JobSource,
  preferences: SearchPreferences,
): Promise<{ total: number; ignored: readonly string[] }> {
  const query = {
    ...searchQueryFor(preferences),
    limit: 1,
    offset: 0,
  };

  if (isRemoteOnly(preferences.placeIds)) {
    query.workModes = ["remote"];
  }

  const page = await source.search(query);

  return { ignored: page.ignored.params, total: page.total };
}

/** The most cards the matches preview shows (`SPEC` §7.0 step 5). */
export const MATCH_PREVIEW_LIMIT = 10;

/** The most FreeHire pages the preview walks to fill those cards. */
export const MATCH_PREVIEW_MAX_PAGES = 5;

/**
 * The first matches, in FreeHire's order, with the widened pull narrowed to the saved places (ADR 0048).
 *
 * The preview walks past postings outside the saved places, so a city preference still fills ten cards where the
 * first page happens to hold few of them. Closed postings are left out here as they are in the poll.
 * @param source The job source.
 * @param preferences The profile's search.
 * @param limit The most matches to return.
 * @param maxPages The most source pages to read.
 * @returns The matching postings, in the source's order.
 */
export async function previewMatches(
  source: JobSource,
  preferences: SearchPreferences,
  limit = MATCH_PREVIEW_LIMIT,
  maxPages = MATCH_PREVIEW_MAX_PAGES,
): Promise<readonly FreehireJobRecord[]> {
  const pageSize = 100;
  const matches: FreehireJobRecord[] = [];

  /**
   * Reads one page and appends its matches.
   * @param pageIndex The zero-based source page.
   * @returns Nothing; the matches array is the result.
   */
  const readPage = async (pageIndex: number): Promise<void> => {
    if (pageIndex >= maxPages) {
      return;
    }

    const page = await source.search({
      ...searchQueryFor(preferences),
      limit: pageSize,
      offset: pageIndex * pageSize,
    });

    if (page.exhausted) {
      return;
    }

    for (const job of page.jobs) {
      if (job.closed_at !== null) {
        continue;
      }

      if (!jobMatchesPlaces(job, preferences.placeIds)) {
        continue;
      }

      matches.push(job);

      if (matches.length >= limit) {
        return;
      }
    }

    if (page.jobs.length < pageSize) {
      return;
    }

    await readPage(pageIndex + 1);
  };

  await readPage(0);

  return matches.slice(0, limit);
}
