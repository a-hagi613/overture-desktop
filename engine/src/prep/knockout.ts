/**
 * The deterministic knockout scan (`docs/SPEC.md` §8 step 3).
 *
 * A posting sometimes states a hard screen in its own copy: authorization to work in one country, no visa
 * sponsorship, a security clearance, a required place of residence, a licence. The scan reads those screens
 * with fixed patterns and compares them with the user's saved facts. It never calls a model, and it **never
 * skips a job**: §8 is explicit that a screen is a ⚠️ on the card, because the person, not the engine, decides
 * whether to apply.
 *
 * Only a clear contradiction raises a flag. An unknown fact never does: "no saved licence" means the question
 * will be asked on the card, not that the role is out of reach.
 *
 * Ported from Overture `0f52307d:src/server/dispatch/knockout.ts`, with the skip verdict replaced by flags and
 * the country table removed: the place is always the one the posting names, compared with the user's own
 * country, never a literal in this module (`§7.0`).
 */

/** The four screens §8 step 3 names, in the order the card shows them. */
export const KNOCKOUT_FLAG_KINDS = [
  "citizenship",
  "security_clearance",
  "relocation",
  "licence",
] as const;

export type KnockoutFlagKind = (typeof KNOCKOUT_FLAG_KINDS)[number];

/** One ⚠️ on the card: what the posting requires, and why it may not fit. */
export interface KnockoutFlag {
  kind: KnockoutFlagKind;
  /** One plain sentence for the card, naming the place or the fact when known. */
  reason: string;
  /** The posting's own words, so the person can check them. */
  quote: string;
}

/** What the scan reads from the posting. */
export interface KnockoutPosting {
  title: string;
  description: string;
  workplace: "remote" | "onsite" | "hybrid" | null;
  /** The job's ISO 3166-1 alpha-2 country, from P3's identity resolution. */
  countryCode: string | null;
  /** The job's place as shown, such as "Dublin, Ireland". */
  place: string | null;
}

/** What the scan reads from the user's saved facts. Absent values are unknown, never negative. */
export interface KnockoutProfile {
  currentCountry: string | null;
  workAuth: string | null;
  workAuthByCountry: ReadonlyMap<string, string>;
  sponsorshipRequired: string | null;
  securityClearance: string | null;
  driversLicence: string | null;
  certifications: string | null;
  willingRelocate: string | null;
}

/** The scan's whole input. */
export interface KnockoutInput {
  posting: KnockoutPosting;
  profile: KnockoutProfile;
}

const WORK_AUTH_PATTERNS: readonly RegExp[] = [
  /(?:must|need|required|required to)\s+(?:to\s+)?(?:be\s+)?(?:legally\s+)?(?:authori[sz]ed|eligible|entitled|able)\s+to\s+work\s+in\s+(?<place>[^.;\n]{2,40})/iu,
  /\bright\s+to\s+work\s+in\s+(?<place>[^.;\n]{2,40})/iu,
  /\bwork\s+authori[sz]ation\s+(?:in|for)\s+(?<place>[^.;\n]{2,40})/iu,
];

const NO_SPONSORSHIP_PATTERNS: readonly RegExp[] = [
  /\bno\s+(?:visa\s+|work\s+)?sponsorship\b/iu,
  /\b(?:do|does)\s+not\s+(?:offer|provide)\s+(?:visa\s+)?sponsorship\b/iu,
  /\b(?:unable|cannot|can(?:no|')t|not able)\s+to\s+(?:offer\s+)?sponsor\b/iu,
  /\bvisa\s+sponsorship\s+(?:is\s+)?not\s+(?:available|offered|provided|possible)\b/iu,
  /\bwithout\s+(?:the\s+need\s+for\s+)?(?:visa\s+)?sponsorship\b/iu,
];

const CLEARANCE_PATTERNS: readonly RegExp[] = [
  /\b(?:(?:active|current|valid)\s+)?security\s+clearance\s+(?:is\s+)?(?:required|needed)\b/iu,
  /\b(?:must|need\s+to|required\s+to)\s+(?:hold|have|obtain)\s+(?:an?\s+)?(?:(?:active|current|valid)\s+)?security\s+clearance\b/iu,
  /\b(?:ability|eligible)\s+to\s+obtain\s+(?:an?\s+)?security\s+clearance\b/iu,
];

const RESIDENCE_PATTERNS: readonly RegExp[] = [
  /\b(?:must|needs?\s+to|required\s+to|requires?)\s+(?:be\s+)?(?:based|located|reside|living|live)\s+in\s+(?<place>[^.;\n]{2,50})/iu,
  /\b(?:residency|residence)\s+(?:in|required\s+in)\s+(?<place>[^.;\n]{2,50})/iu,
];

const LICENCE_PATTERNS: readonly RegExp[] = [
  /\b(?:valid\s+)?driver'?s?\s+licen[cs]e\s+(?:is\s+)?(?:required|mandatory)\b/iu,
  /\b(?:must|need\s+to|required\s+to)\s+(?:hold|have)\s+(?:a\s+)?(?:valid\s+)?driver'?s?\s+licen[cs]e\b/iu,
  /\b(?:active|valid|current)\s+(?:professional\s+)?(?:RN|CPA|PE|P\.?Eng)\s+(?:licen[cs]e|registration)\b[^.;\n]{0,40}\b(?:required|mandatory)\b/iu,
  /\b(?:professional\s+licen[cs]e|licen[cs]ed\s+(?:RN|CPA|PE|P\.?Eng))\b[^.;\n]{0,40}\b(?:required|mandatory)\b/iu,
];

const PREFERRED =
  /\bpreferred\b|\bdesirable\b|\ba\s+plus\b|\bnice\s+to\s+have\b|\bideally\b/iu;

function isPreferred(text: string, index: number): boolean {
  const window = text.slice(Math.max(0, index - 50), index + 70);

  return PREFERRED.test(window);
}

interface Requirement {
  quote: string;
  place: string | null;
}

function findRequirement(
  patterns: readonly RegExp[],
  text: string,
): Requirement | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);

    if (match === null) {
      continue;
    }

    if (isPreferred(text, match.index)) {
      continue;
    }

    return {
      quote: match[0].trim(),
      place: match.groups?.["place"]?.trim() ?? null,
    };
  }

  return null;
}

const NEGATIVE_VALUE =
  /^(?:no|not|none|false|n\/a)\b|\bnot\s+authori[sz]ed\b|\bno\s+(?:work\s+)?authori[sz]ation\b|\brequire(?:s|d)?\s+(?:a\s+)?(?:visa|sponsorship)\b/iu;

const AFFIRMATIVE_VALUE =
  /^(?:yes|true)\b|\bauthori[sz]ed\b|\bcitizen\b|\bpermit\b|\beligible\b|\bclearance\b|\bactive\b|\bvalid\b/iu;

/** How a saved fact reads: a clear yes, a clear no, or a value that does not answer the screen. */
type FactVerdict = "affirmative" | "negative" | "unknown";

function verdictOf(value: string): FactVerdict {
  const trimmed = value.trim();

  if (NEGATIVE_VALUE.test(trimmed)) {
    return "negative";
  }

  return AFFIRMATIVE_VALUE.test(trimmed) ? "affirmative" : "unknown";
}

function normalizePlace(value: string): string {
  return value
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/^the\s+/u, "")
    .trim();
}

function placeMatches(place: string, other: string | null): boolean {
  if (other === null || other.trim() === "") {
    return false;
  }

  const left = normalizePlace(place);
  const right = normalizePlace(other);

  if (left === "" || right === "") {
    return false;
  }

  return left === right || left.includes(right) || right.includes(left);
}

function sentenceAround(text: string, quote: string): string {
  const index = text.indexOf(quote);

  if (index === -1) {
    return quote;
  }

  const start = text.lastIndexOf(".", index) + 1;
  const end = text.indexOf(".", index + quote.length);
  const sentence = text.slice(start, end === -1 ? undefined : end + 1);

  return sentence.trim() === "" ? quote : sentence.trim();
}

function citizenshipFlag(
  input: KnockoutInput,
  text: string,
): KnockoutFlag | null {
  const reasons: string[] = [];
  const quotes: string[] = [];

  const auth = findRequirement(WORK_AUTH_PATTERNS, text);

  if (auth !== null) {
    const { place } = auth;
    const jobCountry = input.posting.countryCode;

    const scoped =
      jobCountry === null
        ? null
        : (input.profile.workAuthByCountry.get(jobCountry) ?? null);

    const saved = scoped ?? input.profile.workAuth;

    const sameCountry =
      place !== null && placeMatches(place, input.profile.currentCountry);

    if (saved !== null && verdictOf(saved) === "negative") {
      reasons.push(
        place === null
          ? "Your saved work authorization says you cannot take this role."
          : `Your saved work authorization says you cannot work in ${place}.`,
      );
      quotes.push(auth.quote);
    } else if (saved === null && place !== null && !sameCountry) {
      reasons.push(
        `This role needs authorization to work in ${place}, which is outside your saved country.`,
      );
      quotes.push(auth.quote);
    }
  }

  const sponsorship = findRequirement(NO_SPONSORSHIP_PATTERNS, text);

  if (
    sponsorship !== null &&
    input.profile.sponsorshipRequired !== null &&
    verdictOf(input.profile.sponsorshipRequired) === "affirmative"
  ) {
    reasons.push(
      "This role does not offer the visa sponsorship your profile needs.",
    );
    quotes.push(sponsorship.quote);
  }

  const [firstQuote] = quotes;

  if (firstQuote === undefined) {
    return null;
  }

  return {
    kind: "citizenship",
    reason: reasons.join(" "),
    quote: sentenceAround(text, firstQuote),
  };
}

function clearanceFlag(
  input: KnockoutInput,
  text: string,
): KnockoutFlag | null {
  const requirement = findRequirement(CLEARANCE_PATTERNS, text);

  if (requirement === null) {
    return null;
  }

  const held = input.profile.securityClearance;

  if (held !== null && verdictOf(held) === "affirmative") {
    return null;
  }

  return {
    kind: "security_clearance",
    reason:
      held === null
        ? "This role requires a security clearance, and your profile lists none."
        : "This role requires a security clearance, and your profile says you do not hold one.",
    quote: sentenceAround(text, requirement.quote),
  };
}

function relocationFlag(
  input: KnockoutInput,
  text: string,
): KnockoutFlag | null {
  if (input.posting.workplace === "remote") {
    return null;
  }

  const requirement = findRequirement(RESIDENCE_PATTERNS, text);
  const place = requirement?.place ?? null;

  if (requirement === null || place === null) {
    return null;
  }

  if (placeMatches(place, input.profile.currentCountry)) {
    return null;
  }

  if (placeMatches(place, input.posting.place)) {
    // The posting restates its own location; the card's place line already shows it.
    return null;
  }

  const willing = input.profile.willingRelocate;

  // A willingness to relocate is the person's own statement, and the flag still tells them the role needs it.
  return {
    kind: "relocation",
    reason:
      willing !== null && verdictOf(willing) === "affirmative"
        ? `This role requires living in ${place}, so you would need to relocate.`
        : `This role requires living in ${place}, which is not your saved country.`,
    quote: sentenceAround(text, requirement.quote),
  };
}

function licenceFlag(input: KnockoutInput, text: string): KnockoutFlag | null {
  const requirement = findRequirement(LICENCE_PATTERNS, text);

  if (requirement === null) {
    return null;
  }

  const { driversLicence, certifications } = input.profile;

  if (
    (driversLicence !== null && verdictOf(driversLicence) === "affirmative") ||
    (certifications !== null && verdictOf(certifications) === "affirmative")
  ) {
    return null;
  }

  return {
    kind: "licence",
    reason:
      "This role requires a licence or certification, and your profile does not show one.",
    quote: sentenceAround(text, requirement.quote),
  };
}

/**
 * Reads every hard screen the posting states and returns the ones that may not fit the user.
 *
 * @param input The posting's copy and the user's saved facts.
 * @returns The ⚠️ flags in card order. Empty means no stated screen conflicts with the facts; it never means
 * the application is allowed, because this scan never decides that.
 */
export function knockoutFlags(input: KnockoutInput): KnockoutFlag[] {
  const text = `${input.posting.title}\n${input.posting.description}`;

  const candidates = [
    citizenshipFlag(input, text),
    clearanceFlag(input, text),
    relocationFlag(input, text),
    licenceFlag(input, text),
  ];

  const flags: KnockoutFlag[] = [];

  for (const candidate of candidates) {
    if (candidate !== null) {
      flags.push(candidate);
    }
  }

  return flags;
}
