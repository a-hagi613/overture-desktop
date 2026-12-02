/**
 * The user's facts and the exact guess whitelist (`docs/SPEC.md` §8).
 *
 * Facts are the only source of truth for an answer. Three questions may be guessed, each flagged ⚠️ on the
 * card; everything on the never-guessed list is left empty for the user, even when the answer looks obvious.
 */

export const TIER_1_FACT_KEYS = [
  "legal_name",
  "email",
  "phone",
  "current_city",
  "current_country",
  "linkedin_url",
  "current_job_title",
  "work_auth",
  "sponsorship_required",
  "notice_period",
  "earliest_start",
  "salary_expectation",
  "willing_relocate",
  "years_total",
  "degree_highest",
  "employment_history",
  "education_history",
  "current_employer",
  "how_did_you_hear",
  "languages",
  "birth_year",
] as const;

export const EEO_FACT_KEYS = [
  "eeo_gender",
  "eeo_race_ethnicity",
  "eeo_hispanic_latino",
  "eeo_veteran",
  "eeo_disability",
] as const;

export const TIER_2_FACT_KEYS = [
  "street_address_line1",
  "street_address_line2",
  "postal_code",
  "state_region",
  "preferred_name",
  "github_url",
  "website_url",
  "skills",
  "certifications",
  "security_clearance",
  "drivers_license",
  "spoken_languages_levels",
  "voice_sample",
  "cover_letter_template",
  ...EEO_FACT_KEYS,
] as const;

export const FACT_KEYS = [...TIER_1_FACT_KEYS, ...TIER_2_FACT_KEYS] as const;

export type Tier1FactKey = (typeof TIER_1_FACT_KEYS)[number];

export type Tier2FactKey = (typeof TIER_2_FACT_KEYS)[number];

export type FactKey = (typeof FACT_KEYS)[number];

const TIER_2_SET: ReadonlySet<string> = new Set(TIER_2_FACT_KEYS);

/**
 * Whether a fact key belongs to the optional second tier.
 * @param key A fact key.
 * @returns True for a Tier 2 key.
 */
export function isTier2FactKey(key: string): key is Tier2FactKey {
  return TIER_2_SET.has(key);
}

const FACT_KEY_SET: ReadonlySet<string> = new Set(FACT_KEYS);

/**
 * Whether a value is a known fact key.
 * @param key A value read from the database or a mapping call.
 * @returns True for one of `FACT_KEYS`.
 */
export function isFactKey(key: string): key is FactKey {
  return FACT_KEY_SET.has(key);
}

/** Answers kept once per country, because the answer depends on where the job is. */
export const COUNTRY_SCOPED_FACT_KEYS = [
  "work_auth",
  "sponsorship_required",
] as const;

export type CountryScopedFactKey = (typeof COUNTRY_SCOPED_FACT_KEYS)[number];

/**
 * Whether a fact is stored per country.
 * @param key A fact key.
 * @returns True for a country-scoped key.
 */
export function isCountryScopedFactKey(
  key: string,
): key is CountryScopedFactKey {
  return COUNTRY_SCOPED_FACT_KEYS.some((candidate) => candidate === key);
}

/** Answers kept once per currency, because a form asks in its own currency. */
export const CURRENCY_SCOPED_FACT_KEYS = ["salary_expectation"] as const;

export type CurrencyScopedFactKey = (typeof CURRENCY_SCOPED_FACT_KEYS)[number];

/**
 * Whether a fact is stored per currency.
 * @param key A fact key.
 * @returns True for a currency-scoped key.
 */
export function isCurrencyScopedFactKey(
  key: string,
): key is CurrencyScopedFactKey {
  return CURRENCY_SCOPED_FACT_KEYS.some((candidate) => candidate === key);
}

/**
 * Whether a value is an ISO 4217 currency code.
 * @param code The candidate code.
 * @returns True for three upper-case letters.
 */
export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/u.test(code);
}

/**
 * The scope key a fact row is stored under: the plain key, or `key:scope` for country and currency facts.
 * @param key The fact key.
 * @param scope The country or currency the answer belongs to, or null for an unscoped fact.
 * @returns The primary key of the `facts` row.
 */
export function scopedFactKey(key: FactKey, scope: string | null): string {
  if (scope === null || scope.length === 0) {
    return key;
  }

  if (!isCountryScopedFactKey(key) && !isCurrencyScopedFactKey(key)) {
    return key;
  }

  return `${key}:${scope.toUpperCase()}`;
}

/** The Tier 1 questions the onboarding "Fill the gaps" step asks. */
export const ONBOARDING_QUESTION_FACT_KEYS = {
  jobTitle: "current_job_title",
  workAuth: "work_auth",
  salary: "salary_expectation",
  hear: "how_did_you_hear",
  eeo: EEO_FACT_KEYS,
} as const;

export const factLabels: Readonly<Record<FactKey, string>> = {
  legal_name: "Legal name",
  email: "Job-search email",
  phone: "Phone",
  current_city: "City",
  current_country: "Country",
  linkedin_url: "LinkedIn",
  current_job_title: "Current job title",
  work_auth: "Work authorisation",
  sponsorship_required: "Sponsorship",
  notice_period: "Notice period",
  earliest_start: "Earliest start",
  salary_expectation: "Salary expectation",
  willing_relocate: "Willing to relocate",
  years_total: "Total years of experience",
  degree_highest: "Highest degree",
  employment_history: "Employment history",
  education_history: "Education",
  current_employer: "Current employer",
  how_did_you_hear: "How you heard about us",
  languages: "Languages",
  birth_year: "Birth year",
  street_address_line1: "Street address",
  street_address_line2: "Address line 2",
  postal_code: "Postal / ZIP code",
  state_region: "State / province / region",
  preferred_name: "Preferred name",
  github_url: "GitHub",
  website_url: "Website",
  skills: "Skills",
  certifications: "Certifications",
  security_clearance: "Security clearance",
  drivers_license: "Driver's licence",
  spoken_languages_levels: "Spoken languages and levels",
  voice_sample: "Voice sample",
  cover_letter_template: "Cover-letter template",
  eeo_gender: "Gender",
  eeo_race_ethnicity: "Race and ethnicity",
  eeo_hispanic_latino: "Hispanic or Latino",
  eeo_veteran: "Veteran status",
  eeo_disability: "Disability",
};

/**
 * The label shown beside a fact on the card.
 * @param key A fact key that may not be known to this version yet.
 * @returns The label, or null for an unknown key.
 */
export function factLabelFor(key: string): string | null {
  if (!isFactKey(key)) {
    return null;
  }

  return factLabels[key];
}

export const factSources = {
  resume: "from your resume",
  user: "you entered",
  review: "from a question you answered",
  import: "imported",
  guess: "guessed from your facts",
} as const;

/** Where a confirmed fact came from (`§8`), in the order the app offers them. */
export const FACT_SOURCE_VALUES = [
  "resume",
  "user",
  "review",
  "import",
  "guess",
] as const;

export type FactSource = (typeof FACT_SOURCE_VALUES)[number];

/** The stored value of each fact the user confirmed; absent keys are unknown, never empty. */
export type FactValues = Readonly<Partial<Record<FactKey, string>>>;

/** The three questions whose answers may be guessed, and only these. */
export const GUESS_KEYS = [
  "how_did_you_hear",
  "preferred_name",
  "age_18_plus",
] as const;

export type GuessKey = (typeof GUESS_KEYS)[number];

/** One guessable question: how its text is recognised and what it may answer. */
export interface GuessRule {
  /** The fact the answer comes from, or null for a constant answer. */
  sourceFact: FactKey | null;
  /** Whether a question's text is this question. */
  matches: (text: string) => boolean;
  /** The answer, or null when the facts do not support one. */
  answer: (facts: FactValues, currentYear: number) => string | null;
}

const HEARD_ABOUT_US_PATTERN =
  /\bhow\s+(?:did|do|would)\s+you\s+(?:hear|heard|find\s+out|learn)\s+(?:about|of)\s+(?:us|this|our)\b/iu;

const PREFERRED_NAME_PATTERN =
  /\b(?:preferred\s+(?:first\s+)?name|name\s+you\s+(?:prefer|go\s+by)|what\s+should\s+we\s+call\s+you)\b/iu;

const AGE_QUESTION_PATTERN =
  /\b(?:are|is)\s+you\s+(?:at\s+least\s+)?(?:18|eighteen)\b|\b18\s+or\s+(?:older|over)\b/iu;

function firstWord(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }

  const [first] = value.trim().split(/\s+/u);
  const found = first === undefined || first.length === 0 ? null : first;

  return found;
}

function birthYear(facts: FactValues): number | null {
  const value = facts.birth_year;

  if (value === undefined || !/^\d{4}$/u.test(value.trim())) {
    return null;
  }

  return Math.trunc(Number(value.trim()));
}

/**
 * The guess whitelist, exactly (`docs/SPEC.md` §8): "How did you hear about us" answers "Job board", the
 * preferred-name question takes the first word of the legal-name fact, and "Are you 18 or older" is answered
 * only from the birth-year fact. Every guess is flagged ⚠️ on the card.
 */
export const GUESS_WHITELIST = {
  how_did_you_hear: {
    sourceFact: "how_did_you_hear",
    matches: (text) => HEARD_ABOUT_US_PATTERN.test(text),
    answer: () => "Job board",
  },
  preferred_name: {
    sourceFact: "legal_name",
    matches: (text) => PREFERRED_NAME_PATTERN.test(text),
    answer: (facts) => firstWord(facts.legal_name),
  },
  age_18_plus: {
    sourceFact: "birth_year",
    matches: (text) => AGE_QUESTION_PATTERN.test(text),
    answer: (facts, currentYear) => {
      const year = birthYear(facts);

      const adult =
        year !== null && year <= currentYear && currentYear - year >= 18;

      return adult ? "Yes" : null;
    },
  },
} as const satisfies Record<GuessKey, GuessRule>;

/**
 * Whether a value is a guessable question.
 * @param key A candidate question key.
 * @returns True for one of `GUESS_KEYS`.
 */
export function isGuessKey(key: string): key is GuessKey {
  return GUESS_KEYS.some((candidate) => candidate === key);
}

/**
 * Guesses one whitelisted answer.
 * @param key Which whitelisted question.
 * @param facts The user's confirmed facts.
 * @param currentYear The user's current calendar year, passed in so the answer is reproducible in tests.
 * @returns The guessed value, or null when the facts do not support a truthful guess.
 */
export function guessAnswer(
  key: GuessKey,
  facts: FactValues,
  currentYear: number,
): string | null {
  const rule: GuessRule = GUESS_WHITELIST[key];

  return rule.answer(facts, currentYear);
}

/** The categories that are never guessed, each with the text that recognises it. */
export const NEVER_GUESSED_CATEGORIES = [
  {
    id: "work_authorization",
    pattern:
      /\b(?:work\s*(?:authori[sz]ation|permit|visa)|authori[sz]ed\s+to\s+work|right\s+to\s+work|eligib(?:le|ility)\s+to\s+work|legally\s+(?:able|authori[sz]ed)\s+to\s+work|citizenship|citizen\s+of|security\s+clearance)\b/iu,
  },
  {
    id: "sponsorship",
    pattern: /\bsponsor(?:ship|ing|ed)?\b|\bvisa\s+sponsor/iu,
  },
  {
    id: "salary",
    pattern:
      /\b(?:salary|compensation|expected\s+(?:pay|salary)|desired\s+(?:pay|salary)|pay\s+expectation|hourly\s+rate|wage)\b/iu,
  },
  {
    id: "start_date",
    pattern:
      /\bstart\s+date\b|\bwhen\s+(?:can|could|would)\s+you\s+(?:start|begin)\b|\bavailable\s+to\s+(?:start|begin)\b|\bearliest\s+(?:start|availability)\b/iu,
  },
  {
    id: "notice_period",
    pattern:
      /\bnotice\s+period\b|\bnotice\s+required\b|\bhow\s+much\s+notice\b/iu,
  },
  {
    id: "relocation",
    pattern: /\brelocat(?:e|es|ion|ing)\b/iu,
  },
  {
    id: "criminal_record",
    pattern:
      /\bcriminal\b|\bconvict(?:ed|ion)\b|\bfelony\b|\bmisdemeanou?r\b|\bbackground\s+(?:check|screen)/iu,
  },
  {
    id: "legal_attestation",
    pattern:
      /\b(?:certif(?:y|ies|ied|ication)|attest(?:s|ation)?|confirm(?:s|ed)?|declare(?:s|d)?)\b/iu,
  },
  {
    id: "eeo_demographics",
    pattern:
      /\b(?:gender|race|racial|ethnicity|ethnic|veteran|disabilit(?:y|ies)|disabled|hispanic|latino|sexual\s+orientation|pronouns?|date\s+of\s+birth)\b/iu,
  },
] as const;

export type NeverGuessedCategory =
  (typeof NEVER_GUESSED_CATEGORIES)[number]["id"];

const NEVER_GUESSED_IDS: ReadonlySet<string> = new Set(
  NEVER_GUESSED_CATEGORIES.map((category) => category.id),
);

/**
 * Every never-guessed category a question's text falls into.
 * @param text The question label or prompt as shown on the ATS form.
 * @returns The matching categories, empty when the question may be answered from facts.
 */
export function neverGuessedCategories(text: string): NeverGuessedCategory[] {
  const found: NeverGuessedCategory[] = [];

  for (const category of NEVER_GUESSED_CATEGORIES) {
    if (category.pattern.test(text)) {
      found.push(category.id);
    }
  }

  return found;
}

/**
 * Whether a question must never be guessed or auto-filled (`docs/SPEC.md` §8), which covers work
 * authorization, sponsorship, salary, start date, notice period, relocation, criminal record, legal
 * attestations, EEO/demographics, and any text containing certify, attest, confirm or declare.
 * @param text The question label or prompt as shown on the ATS form.
 * @returns True when the answer must come from the user.
 */
export function isNeverGuessedQuestion(text: string): boolean {
  return neverGuessedCategories(text).length > 0;
}

/**
 * Whether a category is one of the never-guessed list.
 * @param value A candidate category id.
 * @returns True for a known category.
 */
export function isNeverGuessedCategory(
  value: string,
): value is NeverGuessedCategory {
  return NEVER_GUESSED_IDS.has(value);
}

/**
 * The whitelisted question a label maps to, if any.
 * @param text The question label or prompt.
 * @returns The guess key, or null when the question is not whitelisted or is never guessed.
 */
export function guessKeyForQuestion(text: string): GuessKey | null {
  if (isNeverGuessedQuestion(text)) {
    return null;
  }

  for (const key of GUESS_KEYS) {
    if (GUESS_WHITELIST[key].matches(text)) {
      return key;
    }
  }

  return null;
}
