/**
 * The geography guard behind the SPEC §7.0 lint rule.
 *
 * Search geography is a user preference, never a literal: countries and cities come from FreeHire place ids chosen in
 * onboarding (§7.0). This module holds the vocabulary the lint rule matches and the path rules that let fixtures and
 * tests use real place names.
 */

const COUNTRY_NAMES = [
  "afghanistan",
  "albania",
  "algeria",
  "argentina",
  "armenia",
  "australia",
  "austria",
  "azerbaijan",
  "bahrain",
  "bangladesh",
  "belarus",
  "belgium",
  "bolivia",
  "bosnia and herzegovina",
  "brazil",
  "bulgaria",
  "cambodia",
  "cameroon",
  "canada",
  "chile",
  "china",
  "colombia",
  "costa rica",
  "croatia",
  "cyprus",
  "czech republic",
  "czechia",
  "denmark",
  "ecuador",
  "egypt",
  "estonia",
  "ethiopia",
  "finland",
  "france",
  "georgia",
  "germany",
  "ghana",
  "greece",
  "guatemala",
  "hong kong",
  "hungary",
  "iceland",
  "india",
  "indonesia",
  "iran",
  "iraq",
  "ireland",
  "israel",
  "italy",
  "japan",
  "jordan",
  "kazakhstan",
  "kenya",
  "kuwait",
  "latvia",
  "lebanon",
  "lithuania",
  "luxembourg",
  "malaysia",
  "malta",
  "mexico",
  "moldova",
  "mongolia",
  "montenegro",
  "morocco",
  "myanmar",
  "nepal",
  "netherlands",
  "new zealand",
  "nigeria",
  "north macedonia",
  "norway",
  "oman",
  "pakistan",
  "panama",
  "paraguay",
  "peru",
  "philippines",
  "poland",
  "portugal",
  "qatar",
  "romania",
  "saudi arabia",
  "senegal",
  "serbia",
  "singapore",
  "slovakia",
  "slovenia",
  "south africa",
  "south korea",
  "spain",
  "sri lanka",
  "sweden",
  "switzerland",
  "taiwan",
  "tanzania",
  "thailand",
  "tunisia",
  "turkey",
  "türkiye",
  "ukraine",
  "united arab emirates",
  "united kingdom",
  "united states",
  "uruguay",
  "uzbekistan",
  "venezuela",
  "vietnam",
  "zambia",
] as const;

const CITY_NAMES = [
  "amsterdam",
  "athens",
  "atlanta",
  "auckland",
  "austin",
  "bangkok",
  "barcelona",
  "beijing",
  "belgrade",
  "berlin",
  "bogotá",
  "bogota",
  "boston",
  "bratislava",
  "brisbane",
  "brussels",
  "bucharest",
  "budapest",
  "buenos aires",
  "cairo",
  "cape town",
  "chicago",
  "copenhagen",
  "dallas",
  "delhi",
  "denver",
  "dubai",
  "dublin",
  "edinburgh",
  "frankfurt",
  "geneva",
  "glasgow",
  "hamburg",
  "helsinki",
  "hong kong",
  "houston",
  "istanbul",
  "jakarta",
  "johannesburg",
  "kuala lumpur",
  "kyiv",
  "lagos",
  "lisbon",
  "london",
  "los angeles",
  "lyon",
  "madrid",
  "manchester",
  "manila",
  "melbourne",
  "mexico city",
  "miami",
  "milan",
  "montreal",
  "moscow",
  "mumbai",
  "munich",
  "nairobi",
  "new york",
  "oslo",
  "ottawa",
  "paris",
  "prague",
  "reykjavik",
  "riga",
  "rome",
  "san francisco",
  "santiago",
  "são paulo",
  "sao paulo",
  "seattle",
  "seoul",
  "shanghai",
  "singapore",
  "sofia",
  "stockholm",
  "sydney",
  "tallinn",
  "tel aviv",
  "tokyo",
  "toronto",
  "vancouver",
  "vienna",
  "vilnius",
  "warsaw",
  "washington",
  "wellington",
  "zurich",
  "zürich",
] as const;

/** The literal place names no source file may hard-code, lower-cased and sorted longest first. */
export const HARDCODED_GEOGRAPHY_TERMS: readonly string[] = [
  ...new Set([...COUNTRY_NAMES, ...CITY_NAMES]),
].toSorted((left, right) => right.length - left.length);

function escapePattern(term: string): string {
  return term.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

const GEOGRAPHY_PATTERN = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:${HARDCODED_GEOGRAPHY_TERMS.map((term) => escapePattern(term)).join("|")})(?![\p{L}\p{N}_])`,
  "iu",
);

/** Where place literals are legitimate: recorded fixtures, tests, docs and vendored skills. */
export const GEOGRAPHY_ALLOWED_PATHS = [
  "fixtures/",
  "tests/",
  "docs/",
  ".agents/",
  "overture-private/",
] as const;

/**
 * Whether a repository path may contain a place literal.
 * @param path A repository-relative path.
 * @param extraAllow Paths or prefixes the lint config adds.
 * @returns True for fixtures, tests, docs, vendored skills and configured exceptions.
 */
export function isGeographyAllowedPath(
  path: string,
  extraAllow: readonly string[] = [],
): boolean {
  const normalized = path.replaceAll("\\", "/").replace(/^\.\//u, "");
  const prefixes = [...GEOGRAPHY_ALLOWED_PATHS, ...extraAllow];

  return prefixes.some(
    (prefix) =>
      normalized.startsWith(prefix) ||
      normalized.includes(`/${prefix}`) ||
      normalized === prefix.replace(/\/$/u, ""),
  );
}

export interface HardcodedGeography {
  /** The literal that matched, as written in the source. */
  term: string;
}

/**
 * Finds a hard-coded country or city in a piece of text.
 * @param text A string literal, template chunk or source line.
 * @returns The offending literal, or null when the text names no place.
 */
export function findHardcodedGeography(
  text: string,
): HardcodedGeography | null {
  const match = GEOGRAPHY_PATTERN.exec(text);

  return match?.[0] === undefined ? null : { term: match[0] };
}
