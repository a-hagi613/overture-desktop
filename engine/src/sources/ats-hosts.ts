/**
 * Which ATS family a hostname belongs to (`docs/SPEC.md` §7.2–§7.3).
 *
 * One table, read by identity resolution and later by the adapters that build an API URL from a board. A host outside
 * this table is either the employer's own domain (read with FreeHire's `source` as the hint) or an unsupported ATS,
 * which Health counts by name instead of a generic failure.
 */

import type { Ats } from "@overture/shared/ats";

/** The no-login families Overture has a reader for, mapped to the domains their boards live on. */
const ATS_HOST_DOMAINS: readonly (readonly [string, Ats])[] = [
  ["greenhouse.io", "greenhouse"],
  ["lever.co", "lever"],
  ["ashbyhq.com", "ashby"],
  ["workable.com", "workable"],
  ["personio.com", "personio"],
  ["personio.de", "personio"],
  ["smartrecruiters.com", "smartrecruiters"],
  ["paylocity.com", "paylocity"],
  ["careerplug.com", "careerplug"],
  ["jazzhr.com", "jazzhr"],
  ["applytojob.com", "jazzhr"],
  ["jazz.co", "jazzhr"],
  ["manatal.com", "manatal"],
  ["careers-page.com", "manatal"],
  ["breezy.hr", "breezy"],
  ["softgarden.io", "softgarden"],
  ["pinpointhq.com", "pinpoint"],
  ["teamtailor.com", "teamtailor"],
  ["zohorecruit.com", "zoho_recruit"],
  ["bamboohr.com", "bamboohr"],
  ["recruitee.com", "recruitee"],
  ["hireology.com", "hireology"],
  ["join.com", "join_com"],
  ["hiringthing.com", "hiringthing"],
  ["oasisrecruit.com", "hiringthing"],
  ["rippling.com", "rippling"],
  ["gem.com", "gem"],
  ["jobvite.com", "jobvite"],
  ["herp.careers", "herp"],
  ["isolvedhire.com", "isolved_hire"],
  ["applicantpro.com", "applicantpro"],
  ["catsone.com", "catsone"],
  ["catsone.de", "catsone"],
  ["catsone.eu", "catsone"],
  ["catsone.nl", "catsone"],
  ["onlyfy.com", "onlyfy"],
  ["onlyfy.jobs", "onlyfy"],
  ["myworkdayjobs.com", "workday"],
  ["successfactors.com", "successfactors"],
  ["successfactors.eu", "successfactors"],
  ["sapsf.eu", "successfactors"],
  ["ns2cloud.com", "successfactors"],
];

/** The families `SPEC` §7.3 filters out, recognised only so Health can say why a posting was dropped. */
export const UNSUPPORTED_ATS_FAMILIES = [
  "adp",
  "avature",
  "brassring",
  "cornerstone",
  "dayforce",
  "icims",
  "oracle",
  "phenom",
  "taleo",
  "ukg",
] as const;

export type UnsupportedAtsFamily = (typeof UNSUPPORTED_ATS_FAMILIES)[number];

const UNSUPPORTED_HOST_DOMAINS: readonly (readonly [
  string,
  UnsupportedAtsFamily,
])[] = [
  ["adp.com", "adp"],
  ["avature.net", "avature"],
  ["brassring.com", "brassring"],
  ["csod.com", "cornerstone"],
  ["dayforcehcm.com", "dayforce"],
  ["icims.com", "icims"],
  ["oraclecloud.com", "oracle"],
  ["phenompeople.com", "phenom"],
  ["phenom.com", "phenom"],
  ["taleo.net", "taleo"],
  ["taleo.com", "taleo"],
  ["ultipro.com", "ukg"],
  ["ukg.com", "ukg"],
];

export function isSameHostOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * The ATS family a URL host belongs to, for the boards whose hostnames this app knows.
 * @param hostname A URL hostname, lower case.
 * @returns The family, or null for a host that is not an ATS board.
 */
export function familyForHost(hostname: string): Ats | null {
  const host = hostname.toLowerCase();

  for (const [domain, family] of ATS_HOST_DOMAINS) {
    if (isSameHostOrSubdomain(host, domain)) {
      return family;
    }
  }

  return null;
}

/**
 * The unsupported ATS family a URL host belongs to, so a dropped posting is counted with a reason.
 * @param hostname A URL hostname, lower case.
 * @returns The family, or null when the host is not a known unsupported ATS.
 */
export function unsupportedFamilyForHost(
  hostname: string,
): UnsupportedAtsFamily | null {
  const host = hostname.toLowerCase();

  for (const [domain, family] of UNSUPPORTED_HOST_DOMAINS) {
    if (isSameHostOrSubdomain(host, domain)) {
      return family;
    }
  }

  return null;
}

/** The domain a board identity is rooted at, for an employer that has no domain of its own. */
export const ATS_BOARD_DOMAIN: Record<Ats, string> = {
  applicantpro: "applicantpro.com",
  ashby: "ashbyhq.com",
  bamboohr: "bamboohr.com",
  breezy: "breezy.hr",
  careerplug: "careerplug.com",
  catsone: "catsone.com",
  gem: "gem.com",
  greenhouse: "greenhouse.io",
  herp: "herp.careers",
  hireology: "hireology.com",
  hiringthing: "hiringthing.com",
  isolved_hire: "isolvedhire.com",
  jazzhr: "jazzhr.com",
  jobvite: "jobvite.com",
  join_com: "join.com",
  lever: "lever.co",
  manatal: "manatal.com",
  onlyfy: "onlyfy.com",
  paylocity: "paylocity.com",
  personio: "personio.com",
  pinpoint: "pinpointhq.com",
  recruitee: "recruitee.com",
  rippling: "rippling.com",
  smartrecruiters: "smartrecruiters.com",
  softgarden: "softgarden.io",
  successfactors: "successfactors.com",
  teamtailor: "teamtailor.com",
  workable: "workable.com",
  workday: "myworkdayjobs.com",
  zoho_recruit: "zohorecruit.com",
};
