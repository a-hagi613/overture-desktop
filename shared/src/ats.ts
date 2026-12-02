/**
 * The applicant tracking systems Overture can read, fill and confirm (`docs/SPEC.md` §7.3).
 *
 * Ported from Overture `0f52307d:src/shared/ats.ts` and `src/shared/freehire.ts`, regrouped into the
 * work packages that ship the adapters. FreeHire's `source` facet only ever requests these families, so
 * an unsupported ATS never reaches the engine.
 */

/** Greenhouse ships first and has its own package (P8). */
export const GREENHOUSE_ATS = ["greenhouse"] as const;

/** Bundle A (P10). */
export const BUNDLE_A_ATS = [
  "lever",
  "ashby",
  "workable",
  "smartrecruiters",
  "teamtailor",
  "recruitee",
  "personio",
] as const;

/** Bundle B (P11). */
export const BUNDLE_B_ATS = [
  "bamboohr",
  "breezy",
  "jazzhr",
  "pinpoint",
  "rippling",
  "gem",
  "jobvite",
] as const;

/** Bundle C (P12). */
export const BUNDLE_C_ATS = [
  "manatal",
  "careerplug",
  "zoho_recruit",
  "hireology",
  "softgarden",
  "join_com",
  "hiringthing",
] as const;

/** Bundle D (P12). */
export const BUNDLE_D_ATS = [
  "paylocity",
  "isolved_hire",
  "applicantpro",
  "catsone",
  "onlyfy",
  "herp",
] as const;

/** The two families that need an account and the user's mailbox (P13). */
export const ACCOUNT_ATS = ["workday", "successfactors"] as const;

/** Every supported family, in package order. */
export const ATS_VALUES = [
  ...GREENHOUSE_ATS,
  ...BUNDLE_A_ATS,
  ...BUNDLE_B_ATS,
  ...BUNDLE_C_ATS,
  ...BUNDLE_D_ATS,
  ...ACCOUNT_ATS,
] as const;

export type Ats = (typeof ATS_VALUES)[number];

/** One adapter bundle: the unit one work package ships, tests and reports. */
export const ATS_BUNDLES = {
  greenhouse: GREENHOUSE_ATS,
  bundle_a: BUNDLE_A_ATS,
  bundle_b: BUNDLE_B_ATS,
  bundle_c: BUNDLE_C_ATS,
  bundle_d: BUNDLE_D_ATS,
  accounts: ACCOUNT_ATS,
} as const;

export type AtsBundle = keyof typeof ATS_BUNDLES;

/** Every bundle name, in package order, so a Zod enum can name the same set without a cast. */
export const ATS_BUNDLE_VALUES = [
  "greenhouse",
  "bundle_a",
  "bundle_b",
  "bundle_c",
  "bundle_d",
  "accounts",
] as const satisfies readonly AtsBundle[];

/** The work package that ships each bundle (§21). */
export const BUNDLE_PACKAGE = {
  greenhouse: "P8",
  bundle_a: "P10",
  bundle_b: "P11",
  bundle_c: "P12",
  bundle_d: "P12",
  accounts: "P13",
} as const satisfies Record<AtsBundle, `P${number}`>;

const ATS_SET: ReadonlySet<string> = new Set(ATS_VALUES);

/** Which bundle owns each family; `bundleForAts` reads this and the tests keep it in step with `ATS_BUNDLES`. */
export const BUNDLE_BY_ATS = {
  greenhouse: "greenhouse",
  lever: "bundle_a",
  ashby: "bundle_a",
  workable: "bundle_a",
  smartrecruiters: "bundle_a",
  teamtailor: "bundle_a",
  recruitee: "bundle_a",
  personio: "bundle_a",
  bamboohr: "bundle_b",
  breezy: "bundle_b",
  jazzhr: "bundle_b",
  pinpoint: "bundle_b",
  rippling: "bundle_b",
  gem: "bundle_b",
  jobvite: "bundle_b",
  manatal: "bundle_c",
  careerplug: "bundle_c",
  zoho_recruit: "bundle_c",
  hireology: "bundle_c",
  softgarden: "bundle_c",
  join_com: "bundle_c",
  hiringthing: "bundle_c",
  paylocity: "bundle_d",
  isolved_hire: "bundle_d",
  applicantpro: "bundle_d",
  catsone: "bundle_d",
  onlyfy: "bundle_d",
  herp: "bundle_d",
  workday: "accounts",
  successfactors: "accounts",
} as const satisfies Record<Ats, AtsBundle>;

/**
 * Whether a value names a supported ATS family.
 * @param value A value from a FreeHire source facet, a URL parse or the database.
 * @returns True for one of `ATS_VALUES`.
 */
export function isAts(value: string): value is Ats {
  return ATS_SET.has(value);
}

/**
 * The bundle that owns one family.
 * @param ats The family.
 * @returns Its bundle name.
 */
export function bundleForAts(ats: Ats): AtsBundle {
  return BUNDLE_BY_ATS[ats];
}

/**
 * FreeHire's `source` slugs, mapped to the family name the engine uses. Ported unchanged from Overture
 * (28 families) plus the two account families.
 */
export const FREEHIRE_SOURCE_TO_ATS = {
  greenhouse: "greenhouse",
  lever: "lever",
  ashby: "ashby",
  workable: "workable",
  personio: "personio",
  smartrecruiters: "smartrecruiters",
  manatal: "manatal",
  careerplug: "careerplug",
  jazzhr: "jazzhr",
  teamtailor: "teamtailor",
  zohorecruit: "zoho_recruit",
  bamboohr: "bamboohr",
  recruitee: "recruitee",
  hireology: "hireology",
  breezy: "breezy",
  softgarden: "softgarden",
  join: "join_com",
  pinpoint: "pinpoint",
  hiringthing: "hiringthing",
  rippling: "rippling",
  gem: "gem",
  paylocity: "paylocity",
  isolvedhire: "isolved_hire",
  applicantpro: "applicantpro",
  catsone: "catsone",
  onlyfy: "onlyfy",
  jobvite: "jobvite",
  herp: "herp",
  workday: "workday",
  successfactors: "successfactors",
} as const satisfies Record<string, Ats>;

export type FreehireSource = keyof typeof FREEHIRE_SOURCE_TO_ATS;

/** Every FreeHire source slug with a family, in mapping order. The search sends them as one filter. */
export const FREEHIRE_SOURCES = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "personio",
  "smartrecruiters",
  "manatal",
  "careerplug",
  "jazzhr",
  "teamtailor",
  "zohorecruit",
  "bamboohr",
  "recruitee",
  "hireology",
  "breezy",
  "softgarden",
  "join",
  "pinpoint",
  "hiringthing",
  "rippling",
  "gem",
  "paylocity",
  "isolvedhire",
  "applicantpro",
  "catsone",
  "onlyfy",
  "jobvite",
  "herp",
  "workday",
  "successfactors",
] as const satisfies readonly FreehireSource[];

const ATS_BY_SOURCE = new Map<string, Ats>(
  Object.entries(FREEHIRE_SOURCE_TO_ATS),
);

/**
 * Maps a FreeHire `source` slug to its family.
 * @param source The slug FreeHire returned.
 * @returns The family, or null when FreeHire sent a slug no adapter can fill.
 */
export function atsForFreehireSource(source: string): Ats | null {
  return ATS_BY_SOURCE.get(source) ?? null;
}

/**
 * The FreeHire source filter for the families whose adapters exist, so unsupported postings are never fetched.
 * @param families The families to request.
 * @returns The comma-separated `source` value.
 */
export function freehireSourceFilter(families: readonly Ats[]): string {
  const wanted = new Set<Ats>(families);
  const slugs: string[] = [];

  for (const [slug, family] of Object.entries(FREEHIRE_SOURCE_TO_ATS)) {
    if (wanted.has(family)) {
      slugs.push(slug);
    }
  }

  return slugs.join(",");
}
