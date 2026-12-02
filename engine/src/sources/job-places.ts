/**
 * A FreeHire posting read as the places a person can save (`docs/SPEC.md` §7.0, §7.1, Overture ADR 0048).
 *
 * The pull and the match are two halves. Saved places become FreeHire facets, which widen deliberately: a city also
 * asks for its country so a spelling FreeHire does not know cannot hide that country's jobs (ADR 0048). The exact
 * match is the other half: a posting is kept only when its own place ids intersect the saved ids, so a saved city
 * does not become its whole country and a same-named city in another country stays out. Remote scopes are ids too,
 * so a saved remote country never matches an onsite job.
 *
 * Ported from Overture `0f52307d:src/server/places/job-places.ts`, without the geo catalog: FreeHire already sends
 * ISO country codes, region slugs, metro values and city names, and the continent comes from the region slug.
 */

import type { FreehireJobRecord } from "@overture/shared/freehire";
import type { ContinentCode } from "@overture/shared/places";
import {
  cityPlaceId,
  countryPlaceId,
  FREEHIRE_REGIONS,
  freehireRegionSlugForValue,
  metroPlaceId,
  regionPlaceId,
  REMOTE_WORLDWIDE_ID,
  remoteContinentPlaceId,
  remoteCountryPlaceId,
} from "@overture/shared/places";

/** The continents each FreeHire region covers, so a UK-only remote role still answers `Remote · Europe`. */
const CONTINENTS_BY_REGION = new Map<string, readonly ContinentCode[]>(
  FREEHIRE_REGIONS.map((region) => [region.slug, region.continentCodes]),
);

/** The fields of a FreeHire record that decide its places. */
export type PlaceJob = Pick<
  FreehireJobRecord,
  "countries" | "regions" | "metros" | "cities" | "work_mode"
>;

/**
 * The ISO alpha-2 codes one posting lists, lower case and deduplicated.
 * @param job The FreeHire record.
 * @returns The country codes, sorted.
 */
function countryCodesOf(job: PlaceJob): string[] {
  const codes = new Set<string>();

  for (const value of job.countries ?? []) {
    const code = value.trim().toLowerCase();

    if (/^[a-z]{2}$/u.test(code)) {
      codes.add(code);
    }
  }

  return [...codes].toSorted();
}

/**
 * The FreeHire region slugs one posting lists, read from a slug or a name.
 * @param job The FreeHire record.
 * @returns The region slugs, sorted.
 */
function regionSlugsOf(job: PlaceJob): string[] {
  const slugs = new Set<string>();

  for (const value of job.regions ?? []) {
    const slug = freehireRegionSlugForValue(value);

    if (slug !== null) {
      slugs.add(slug);
    }
  }

  return [...slugs].toSorted();
}

/**
 * Every canonical place id a posting is published for.
 *
 * A posting with no country has no physical place; when it is remote it still matches `Remote · Worldwide`. A
 * remote posting also carries its country and continent scopes, because that is what a saved remote-country
 * preference means.
 * @param job The FreeHire record.
 * @returns The sorted, deduplicated place ids.
 */
export function jobPlaceIds(job: PlaceJob): string[] {
  const countries = countryCodesOf(job);
  const remote = job.work_mode === "remote";

  if (countries.length === 0) {
    return remote ? [REMOTE_WORLDWIDE_ID] : [];
  }

  const ids = new Set<string>();

  for (const code of countries) {
    ids.add(countryPlaceId(code));
  }

  const regions = regionSlugsOf(job);

  for (const slug of regions) {
    ids.add(regionPlaceId(slug));
  }

  for (const value of job.metros ?? []) {
    if (value.trim() !== "") {
      ids.add(metroPlaceId(value));
    }
  }

  for (const value of job.cities ?? []) {
    const city = value.trim();

    if (city === "") {
      continue;
    }

    for (const code of countries) {
      ids.add(cityPlaceId(code, city));
    }
  }

  if (remote) {
    const continents = new Set<ContinentCode>();

    for (const code of countries) {
      ids.add(remoteCountryPlaceId(code));
    }

    for (const slug of regions) {
      for (const continent of CONTINENTS_BY_REGION.get(slug) ?? []) {
        continents.add(continent);
      }
    }

    for (const continent of continents) {
      ids.add(remoteContinentPlaceId(continent));
    }

    ids.add(REMOTE_WORLDWIDE_ID);
  }

  return [...ids].toSorted();
}

/**
 * Whether a posting is published for at least one saved place.
 * @param job The FreeHire record.
 * @param savedIds The profile's canonical place ids.
 * @returns True when the posting intersects the saved places, or when the profile saved none.
 */
export function jobMatchesPlaces(
  job: PlaceJob,
  savedIds: readonly string[],
): boolean {
  if (savedIds.length === 0) {
    return true;
  }

  const saved = new Set(savedIds);

  return jobPlaceIds(job).some((id) => saved.has(id));
}
