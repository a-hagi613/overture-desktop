/**
 * The place picker's live data: FreeHire's own facet vocabulary and its city lookup (`SPEC` §7.0 step 4, §7.1).
 *
 * The desktop never ships a country or city list — the geography guard and the spec both say a place is data, not a
 * literal — so the picker reads FreeHire: `/jobs/facets` gives the live countries, regions, metros and cities with
 * their posting counts, and `/geo/cities` answers a typed prefix. Country labels come from the platform's region
 * names; every other label is the value FreeHire itself spells.
 */

import { z } from "zod";

import type { PlaceSuggestion } from "@overture/shared/places";
import {
  cityPlaceId,
  countryPlaceId,
  countryName,
  FREEHIRE_REGIONS,
  isFreehireRegionSlug,
  metroPlaceId,
  metroNameFromSlug,
  placeNameFromSlug,
  placeSlug,
  regionPlaceId,
} from "@overture/shared/places";

const countsSchema = z.record(z.string(), z.number());

const placeFacetsSchema = z.object({
  data: z
    .object({
      facets: z
        .object({
          countries: countsSchema.optional(),
          metros: countsSchema.optional(),
          regions: countsSchema.optional(),
        })
        .loose(),
    })
    .loose(),
});

/** One picker suggestion with the number of live postings FreeHire counts for it. */
export interface PlaceOption {
  suggestion: PlaceSuggestion;
  count: number;
}

/**
 * What one read of FreeHire's facets gives the picker. Cities are absent on purpose: the facet is a bare name with
 * no country, and a city id needs one, so the picker takes cities from FreeHire's `/geo/cities` lookup instead.
 */
export interface PlaceCatalog {
  countries: readonly PlaceOption[];
  regions: readonly PlaceOption[];
  metros: readonly PlaceOption[];
}

function optionsOf(
  counts: Record<string, number> | undefined,
  suggestion: (value: string) => PlaceSuggestion | null,
): PlaceOption[] {
  if (counts === undefined) {
    return [];
  }

  return Object.entries(counts).flatMap(([value, count]) => {
    const parsed = suggestion(value);

    return parsed === null ? [] : [{ count, suggestion: parsed }];
  });
}

/**
 * Reads FreeHire's `/jobs/facets` answer as picker options.
 * @param payload The parsed JSON body.
 * @returns The countries, regions, metros and cities, each labelled.
 */
export function readPlaceCatalog(
  payload: z.input<typeof placeFacetsSchema>,
): PlaceCatalog {
  const { facets } = placeFacetsSchema.parse(payload).data;

  return {
    countries: optionsOf(facets.countries, (value) =>
      /^[a-z]{2}$/u.test(value)
        ? {
            id: countryPlaceId(value),
            kind: "country",
            label: countryName(value),
            meta: "",
          }
        : null,
    ),
    metros: optionsOf(facets.metros, (value) => ({
      id: metroPlaceId(value),
      kind: "metro",
      label: metroNameFromSlug(placeSlug(value)),
      meta: "Metro",
    })),
    regions: optionsOf(facets.regions, (value) =>
      isFreehireRegionSlug(value)
        ? {
            id: regionPlaceId(value),
            kind: "region",
            label:
              FREEHIRE_REGIONS.find((region) => region.slug === value)?.name ??
              value,
            meta: "",
          }
        : null,
    ),
  };
}

/**
 * Filters a catalog to what a typed query names. A country matches on its code or its label, every other option on
 * its label's slug, so a short prefix finds a city without the person spelling it out.
 * @param query What the person typed.
 * @param catalog The live catalog.
 * @param limit The most suggestions to return.
 * @returns The matching options, in catalog order.
 */
export function suggestPlaces(
  query: string,
  catalog: PlaceCatalog,
  limit = 20,
): readonly PlaceOption[] {
  const folded = placeSlug(query);

  if (folded === "") {
    return [];
  }

  return [...catalog.countries, ...catalog.regions, ...catalog.metros]
    .filter((option) => {
      const label = placeSlug(option.suggestion.label);
      const id = option.suggestion.id.toLowerCase();

      return label.includes(folded) || id.includes(folded);
    })
    .slice(0, Math.max(0, limit));
}

const citiesResponseSchema = z.object({
  data: z.array(z.object({ country: z.string(), value: z.string() }).loose()),
});

/** The FreeHire city lookup the picker calls while a person types. */
export const FREEHIRE_CITY_PATH = "/api/v1/geo/cities";

type CityFetcher = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The live city search: FreeHire's own spellings, one request per typed prefix, cached so typing back and forth costs
 * nothing. Every failure answers an empty list, so the picker still shows the offline countries and regions.
 * @param options The FreeHire origin, an optional fetcher, the cache bounds and the timeout.
 * @returns A lookup from a typed prefix to at most fifty cities.
 */
export function createCityLookup(options: {
  baseUrl: string;
  fetchImpl?: CityFetcher;
  now?: () => number;
  ttlMs?: number;
  maxEntries?: number;
  timeoutMs?: number;
}) {
  const fetchImpl: CityFetcher =
    options.fetchImpl ?? (async (url, init) => await fetch(url, init));

  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? 10 * 60_000;
  const maxEntries = options.maxEntries ?? 200;
  const timeoutMs = options.timeoutMs ?? 2500;
  const origin = options.baseUrl.replace(/\/+$/u, "");

  const cache = new Map<
    string,
    { at: number; hits: readonly PlaceSuggestion[] }
  >();

  return async function lookup(
    query: string,
  ): Promise<readonly PlaceSuggestion[]> {
    const trimmed = query.trim();

    if (trimmed.length < 2) {
      return [];
    }

    const key = trimmed.toLowerCase();
    const cached = cache.get(key);

    if (cached !== undefined) {
      if (now() - cached.at < ttlMs) {
        return cached.hits;
      }

      cache.delete(key);
    }

    const empty: readonly PlaceSuggestion[] = [];

    try {
      const response = await fetchImpl(
        `${origin}${FREEHIRE_CITY_PATH}?q=${encodeURIComponent(trimmed)}`,
        {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );

      if (!response.ok) {
        return empty;
      }

      const parsed = citiesResponseSchema.parse(await response.json());
      const seen = new Set<string>();
      const hits: PlaceSuggestion[] = [];

      for (const row of parsed.data) {
        const country = row.country.trim().toLowerCase();

        if (!/^[a-z]{2}$/u.test(country) || row.value.trim() === "") {
          continue;
        }

        const id = cityPlaceId(country, row.value);
        const dedupe = `${country}:${placeSlug(row.value)}`;

        if (seen.has(dedupe)) {
          continue;
        }

        seen.add(dedupe);
        hits.push({
          id,
          kind: "city",
          label: placeNameFromSlug(placeSlug(row.value)),
          meta: countryName(country),
        });
      }

      cache.delete(key);

      while (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;

        if (oldest === undefined) {
          break;
        }

        cache.delete(oldest);
      }

      cache.set(key, { at: now(), hits });

      return hits;
    } catch {
      return empty;
    }
  };
}
