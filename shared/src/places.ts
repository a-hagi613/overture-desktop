/**
 * Canonical place ids: the vocabulary a saved search profile and a FreeHire query agree on (`docs/SPEC.md` §7.0).
 *
 * Ported from Overture `0f52307d:src/shared/places.ts` (issue #683, ADR 0048). Physical places follow FreeHire's own
 * lists — `country:<iso2>`, `region:<slug>`, `metro:<slug>`, `city:<iso2>:<slug>` — and remote work is an explicit
 * scope on top: `remote:country:<iso2>`, `remote:continent:<code>`, `remote:worldwide`.
 *
 * No place name is written here: a country label comes from the platform's own region names, a region label from
 * FreeHire's nine region slugs, and a city or metro label from the slug a person saved. Search geography is a user
 * preference, never a literal (SPEC §7.0).
 */

import { z } from "zod";

export const PLACE_KINDS = [
  "country",
  "region",
  "metro",
  "city",
  "remote_country",
  "remote_continent",
  "remote_worldwide",
] as const;

export type PlaceKind = (typeof PLACE_KINDS)[number];

/** The continent codes the FreeHire regions roll up to. */
export const CONTINENT_CODES = [
  "AF",
  "AN",
  "AS",
  "EU",
  "NA",
  "OC",
  "SA",
] as const;

export type ContinentCode = (typeof CONTINENT_CODES)[number];

const CONTINENT_CODE_SET: ReadonlySet<string> = new Set(CONTINENT_CODES);

/**
 * Whether a string is one of the continent codes.
 * @param value The candidate.
 * @returns True for AF, AN, AS, EU, NA, OC or SA.
 */
export function isContinentCode(value: string): value is ContinentCode {
  return CONTINENT_CODE_SET.has(value);
}

/** FreeHire's region slug for each continent, exactly as its `regions` facet spells them. */
export const FREEHIRE_REGION_BY_CONTINENT = {
  AF: "africa",
  AN: "antarctica",
  AS: "asia",
  EU: "eu",
  NA: "north_america",
  OC: "oceania",
  SA: "south_america",
} as const satisfies Record<ContinentCode, string>;

/** FreeHire's region slugs that are real `regions` facet values: the facility's nine regions. */
export const FREEHIRE_REGION_SLUGS = [
  "africa",
  "apac",
  "cis",
  "eu",
  "global",
  "latam",
  "mena",
  "north_america",
  "uk",
] as const;

export type FreehireRegionSlug = (typeof FREEHIRE_REGION_SLUGS)[number];

const FREEHIRE_REGION_SLUG_SET: ReadonlySet<string> = new Set(
  FREEHIRE_REGION_SLUGS,
);

/**
 * The platform's own name for a country, by ISO alpha-2 code: no country name is written into this repo.
 * Source: MDN `Intl.DisplayNames` (`https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DisplayNames`),
 * where `of()` returns `undefined` for a code the runtime does not know.
 */
const REGION_DISPLAY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The readable name of an ISO alpha-2 country code.
 * @param code A country code, any case.
 * @returns The platform's English name, or the upper-case code when it knows none.
 */
export function countryName(code: string): string {
  const upper = code.trim().toUpperCase();

  if (upper.length !== 2) {
    return upper;
  }

  const name = REGION_DISPLAY_NAMES.of(upper);

  return name === undefined || name === "Unknown Region" ? upper : name;
}

/**
 * The one-letter group FreeHire's `uk` region stands for, named through the platform table above.
 * @returns The region's display name.
 */
function ukRegionName(): string {
  return countryName("GB");
}

/** One FreeHire region: the slug its facet accepts and the continent codes it covers. */
export interface FreehireRegion {
  readonly slug: FreehireRegionSlug;
  readonly name: string;
  readonly continentCodes: readonly ContinentCode[];
}

/**
 * The nine regions FreeHire publishes, with the label a picker shows. The labels are computed from the region slug
 * and the platform table, never typed as place literals.
 */
export const FREEHIRE_REGIONS: readonly FreehireRegion[] = [
  { continentCodes: ["NA"], name: "North America", slug: "north_america" },
  { continentCodes: ["EU"], name: "Europe", slug: "eu" },
  { continentCodes: ["EU"], name: ukRegionName(), slug: "uk" },
  { continentCodes: ["AS", "OC"], name: "Asia Pacific", slug: "apac" },
  { continentCodes: ["SA"], name: "Latin America", slug: "latam" },
  {
    continentCodes: ["AS", "AF"],
    name: "Middle East & North Africa",
    slug: "mena",
  },
  { continentCodes: ["AF"], name: "Africa", slug: "africa" },
  { continentCodes: ["AS", "EU"], name: "CIS", slug: "cis" },
  {
    continentCodes: ["AF", "AN", "AS", "EU", "NA", "OC", "SA"],
    name: "Global",
    slug: "global",
  },
];

const REGION_BY_SLUG = new Map<string, FreehireRegion>(
  FREEHIRE_REGIONS.map((region) => [region.slug, region]),
);

const REGION_SLUG_BY_NAME = new Map<string, FreehireRegionSlug>(
  FREEHIRE_REGIONS.map((region) => [regionSlug(region.name), region.slug]),
);

/**
 * The FreeHire `regions` facet slug a region name or slug stands for. The facet only accepts FreeHire's own slugs
 * (`eu`, `uk`, `apac`, …); a saved id built from a label still resolves.
 * @param value A region label ("Europe") or a FreeHire slug ("eu").
 * @returns The facet slug, or null when the value names no FreeHire region.
 */
export function freehireRegionSlugForValue(
  value: string,
): FreehireRegionSlug | null {
  const slug = regionSlug(value);

  if (isFreehireRegionSlug(slug)) {
    return slug;
  }

  return REGION_SLUG_BY_NAME.get(slug) ?? null;
}

/**
 * Whether a slug is one of FreeHire's nine regions.
 * @param value The candidate.
 * @returns True for a region slug the `regions` facet accepts.
 */
export function isFreehireRegionSlug(
  value: string,
): value is FreehireRegionSlug {
  return FREEHIRE_REGION_SLUG_SET.has(value);
}

/**
 * The label a picker shows for a FreeHire region slug.
 * @param slug The region slug.
 * @returns The label, or the humanised slug for a value FreeHire no longer publishes.
 */
export function freehireRegionName(slug: string): string {
  return REGION_BY_SLUG.get(slug)?.name ?? placeNameFromSlug(slug);
}

/** A worldwide remote scope: any remote job, wherever FreeHire places it. */
export const REMOTE_WORLDWIDE_ID = "remote:worldwide";

const PLACE_ID_MAX = 120;

const countryIdPattern = /^country:(?<code>[a-z]{2})$/u;
const regionIdPattern = /^region:(?<slug>[a-z0-9]+(?:_[a-z0-9]+)*)$/u;
const metroIdPattern = /^metro:(?<slug>[a-z0-9]+(?:-[a-z0-9]+)*)$/u;

const cityIdPattern =
  /^city:(?<code>[a-z]{2}):(?<slug>[a-z0-9]+(?:-[a-z0-9]+)*)$/u;

const remoteCountryIdPattern = /^remote:country:(?<code>[a-z]{2})$/u;

const remoteContinentIdPattern =
  /^remote:continent:(?<code>AF|AN|AS|EU|NA|OC|SA)$/u;

export interface ParsedPlaceId {
  id: string;
  kind: PlaceKind;
  /** The ISO alpha-2 country code for a country or city id, lower case. */
  countryCode: string | null;
  /** The slug of a region, metro or city id. */
  slug: string | null;
  continentCode: ContinentCode | null;
}

/**
 * Folds a place name to the slug a place id carries: lower case, accents removed, every run of other characters one
 * hyphen, so "A Coruña" and "a-coruna" name the same slug.
 * @param value The place name or an existing slug.
 * @returns The slug.
 */
export function placeSlug(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
}

/**
 * Folds a region name to a FreeHire region slug, which uses underscores ("north_america").
 * @param value The region name or an existing FreeHire slug.
 * @returns The region slug.
 */
export function regionSlug(value: string): string {
  return placeSlug(value).replaceAll("-", "_");
}

/**
 * The label a slug carries back: every hyphen-separated word capitalised.
 * @param slug A metro or city slug.
 * @returns The readable name.
 */
export function placeNameFromSlug(slug: string): string {
  return slug
    .split(/[-_]/u)
    .filter((word) => word !== "")
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

/**
 * The FreeHire `metros` facet value a metro slug came from. FreeHire spells a metro as `<name> (<country>)`; the id
 * keeps the folded slug, so the country suffix is read back from the last hyphen segment.
 * @param slug A metro slug such as `aachen-de`.
 * @returns The facet value, or the humanised slug when it carries no country suffix.
 */
export function metroNameFromSlug(slug: string): string {
  const parts = slug.split("-").filter((part) => part !== "");
  const last = parts.at(-1) ?? "";
  const head = parts.slice(0, -1);

  if (parts.length < 2 || !/^[a-z]{2}$/u.test(last)) {
    return placeNameFromSlug(slug);
  }

  return `${placeNameFromSlug(head.join("-"))} (${last.toUpperCase()})`;
}

export function countryPlaceId(code: string): string {
  return `country:${code.trim().toLowerCase()}`;
}

export function regionPlaceId(value: string): string {
  return `region:${freehireRegionSlugForValue(value) ?? regionSlug(value)}`;
}

export function metroPlaceId(value: string): string {
  return `metro:${placeSlug(value)}`;
}

export function cityPlaceId(countryCode: string, city: string): string {
  return `city:${countryCode.trim().toLowerCase()}:${placeSlug(city)}`;
}

export function remoteCountryPlaceId(code: string): string {
  return `remote:country:${code.trim().toLowerCase()}`;
}

export function remoteContinentPlaceId(code: ContinentCode): string {
  return `remote:continent:${code}`;
}

/**
 * Reads a canonical place id without touching any catalog, so a stored target is validated on the edge.
 * @param value The candidate id.
 * @returns The parsed id, or null when the value is not a place id.
 */
export function parsePlaceId(value: string): ParsedPlaceId | null {
  const id = value.trim();
  const remoteCountry = remoteCountryIdPattern.exec(id);
  const remoteContinent = remoteContinentIdPattern.exec(id);
  const remoteContinentCode = remoteContinent?.groups?.["code"] ?? "";
  const country = countryIdPattern.exec(id);
  const region = regionIdPattern.exec(id);
  const metro = metroIdPattern.exec(id);
  const city = cityIdPattern.exec(id);

  if (id === REMOTE_WORLDWIDE_ID) {
    return {
      continentCode: null,
      countryCode: null,
      id,
      kind: "remote_worldwide",
      slug: null,
    };
  }

  if (remoteCountry !== null) {
    return {
      continentCode: null,
      countryCode: remoteCountry.groups?.["code"] ?? null,
      id,
      kind: "remote_country",
      slug: null,
    };
  }

  if (remoteContinent !== null && isContinentCode(remoteContinentCode)) {
    return {
      continentCode: remoteContinentCode,
      countryCode: null,
      id,
      kind: "remote_continent",
      slug: null,
    };
  }

  if (country !== null) {
    return {
      continentCode: null,
      countryCode: country.groups?.["code"] ?? null,
      id,
      kind: "country",
      slug: null,
    };
  }

  if (region !== null) {
    return {
      continentCode: null,
      countryCode: null,
      id,
      kind: "region",
      slug: region.groups?.["slug"] ?? null,
    };
  }

  if (metro !== null) {
    return {
      continentCode: null,
      countryCode: null,
      id,
      kind: "metro",
      slug: metro.groups?.["slug"] ?? null,
    };
  }

  if (city !== null) {
    return {
      continentCode: null,
      countryCode: city.groups?.["code"] ?? null,
      id,
      kind: "city",
      slug: city.groups?.["slug"] ?? null,
    };
  }

  return null;
}

/**
 * Whether a string is a canonical place id.
 * @param value The candidate.
 * @returns True for a country, region, metro, city or remote scope id.
 */
export function isPlaceId(value: string): boolean {
  return parsePlaceId(value) !== null;
}

/** A saved place: a canonical id, validated by shape alone so a free-text string never becomes one. */
export const placeIdSchema = z
  .string()
  .trim()
  .min(6)
  .max(PLACE_ID_MAX)
  .refine(isPlaceId, { message: "not a canonical place id" });

/** One suggestion a place picker renders, and the only shape a picker may commit to a target. */
export const placeSuggestionSchema = z.object({
  id: placeIdSchema,
  label: z.string().min(1),
  meta: z.string(),
  kind: z.enum(PLACE_KINDS),
});

export type PlaceSuggestion = z.infer<typeof placeSuggestionSchema>;

/** The words a person uses for remote work, which make a place string an explicit remote scope. */
export const REMOTE_PLACE_WORDS = [
  "remote",
  "fully remote",
  "work from home",
  "wfh",
  "anywhere",
  "worldwide",
  "distributed",
  "telecommute",
  "telework",
  "home based",
] as const;

/**
 * Splits a region value into the continent it belongs to, when the value names one.
 * @param value A region slug or name, such as `north_america` or `Europe`.
 * @returns The continent code, or null for an unknown region.
 */
export function continentCodeForRegionValue(
  value: string,
): ContinentCode | null {
  const slug = regionSlug(value);

  const match = CONTINENT_CODES.find(
    (code) => FREEHIRE_REGION_BY_CONTINENT[code] === slug,
  );

  return match ?? null;
}

/**
 * The label and quiet second line a picker shows for an id it has no catalog data for.
 * @param id A canonical place id.
 * @returns The fallback label.
 */
export function placeFallbackLabel(id: string): string {
  const parsed = parsePlaceId(id);

  if (parsed === null) {
    return id;
  }

  if (parsed.kind === "country") {
    return countryName(parsed.countryCode ?? "");
  }

  if (parsed.kind === "region") {
    return freehireRegionName(parsed.slug ?? "");
  }

  if (parsed.kind === "metro") {
    return metroNameFromSlug(parsed.slug ?? "");
  }

  if (parsed.kind === "city") {
    return placeNameFromSlug(parsed.slug ?? "");
  }

  if (parsed.kind === "remote_country") {
    return `Remote · ${countryName(parsed.countryCode ?? "")}`;
  }

  if (parsed.kind === "remote_continent") {
    return `Remote · ${parsed.continentCode ?? ""}`;
  }

  return "Remote · Worldwide";
}

/**
 * The label, second line and kind a picker, pill or drawer shows for one canonical place id.
 * @param id The canonical place id.
 * @returns The display record; a humanised fallback for an id outside the catalog.
 */
export function describePlaceId(id: string): PlaceSuggestion {
  const parsed = parsePlaceId(id);

  if (parsed === null) {
    return { id, kind: "country", label: placeFallbackLabel(id), meta: "" };
  }

  if (parsed.kind === "city") {
    return {
      id,
      kind: parsed.kind,
      label: placeNameFromSlug(parsed.slug ?? ""),
      meta: countryName(parsed.countryCode ?? ""),
    };
  }

  if (parsed.kind === "metro") {
    return {
      id,
      kind: parsed.kind,
      label: metroNameFromSlug(parsed.slug ?? ""),
      meta: "Metro",
    };
  }

  if (parsed.kind === "remote_continent") {
    return {
      id,
      kind: parsed.kind,
      label: placeFallbackLabel(id),
      meta: "Remote",
    };
  }

  if (parsed.kind === "remote_worldwide") {
    return {
      id,
      kind: parsed.kind,
      label: "Remote · Worldwide",
      meta: "Anywhere",
    };
  }

  return { id, kind: parsed.kind, label: placeFallbackLabel(id), meta: "" };
}

/**
 * The display records for a saved profile's place ids, in saved order.
 * @param ids The canonical place ids.
 * @returns One record per id, deduplicated.
 */
export function describePlaceIds(
  ids: readonly string[],
): readonly PlaceSuggestion[] {
  const seen = new Set<string>();

  return ids.flatMap((id) => {
    if (seen.has(id)) {
      return [];
    }

    seen.add(id);

    return [describePlaceId(id)];
  });
}

/** The FreeHire search facets one saved place set turns into. Geography widens in FreeHire, so every facet is OR. */
export interface PlaceSearchFacets {
  countries: string[];
  regions: string[];
  metros: string[];
  cities: string[];
  placeIds: string[];
}

const CONTINENT_REGION_FACET = new Map<ContinentCode, FreehireRegionSlug>([
  ["AF", "africa"],
  ["AS", "apac"],
  ["EU", "eu"],
  ["NA", "north_america"],
  ["OC", "apac"],
  ["SA", "latam"],
]);

/**
 * The FreeHire `regions` facet value a continent place stands for, or null when FreeHire has no such region.
 * @param code The continent code.
 * @returns The region slug, or null.
 */
export function freehireRegionFacetForContinent(
  code: ContinentCode,
): FreehireRegionSlug | null {
  return CONTINENT_REGION_FACET.get(code) ?? null;
}

/**
 * Turns saved place ids into the FreeHire search facets that pull every job that could match them. A city sends its
 * own name; a country or remote country sends its country. The exact match narrows the result to the saved ids.
 * @param ids The canonical place ids.
 * @returns The facets, sorted, plus the ids the profile keeps for display.
 */
export function placeSearchFacets(ids: readonly string[]): PlaceSearchFacets {
  const countries = new Set<string>();
  const regions = new Set<string>();
  const metros = new Set<string>();
  const cities = new Set<string>();

  for (const id of ids) {
    const parsed = parsePlaceId(id);

    if (parsed === null) {
      continue;
    }

    if (
      (parsed.kind === "country" || parsed.kind === "remote_country") &&
      parsed.countryCode !== null
    ) {
      countries.add(parsed.countryCode);
    }

    if (parsed.kind === "region" && parsed.slug !== null) {
      const facet = freehireRegionSlugForValue(parsed.slug);

      if (facet !== null) {
        regions.add(facet);
      }
    }

    if (parsed.kind === "remote_continent" && parsed.continentCode !== null) {
      const facet = freehireRegionFacetForContinent(parsed.continentCode);

      if (facet !== null) {
        regions.add(facet);
      }
    }

    if (parsed.kind === "metro" && parsed.slug !== null) {
      metros.add(metroNameFromSlug(parsed.slug));
    }

    if (parsed.kind === "city" && parsed.countryCode !== null) {
      // A picked city comes from FreeHire's own place list, so its spelling is one FreeHire knows. Sending the
      // country too would turn a city into a country search and bury the city's jobs under the country's newest
      // postings; the exact place match still keeps a same-named city in another country out.
      cities.add(placeNameFromSlug(parsed.slug ?? ""));
    }
  }

  return {
    cities: [...cities].toSorted(),
    countries: [...countries].toSorted(),
    metros: [...metros].toSorted(),
    placeIds: [...new Set(ids)].toSorted(),
    regions: [...regions].toSorted(),
  };
}
