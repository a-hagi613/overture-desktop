/**
 * Deterministic question rules and the built-in catalog (`docs/SPEC.md` §8 step 4).
 *
 * Resolution order is rules → catalog → bank → one mapping call. Rules and catalog are fixed patterns, so the
 * common questions of every ATS cost nothing and can never drift: a first name is a `legal_name`, a privacy
 * notice is a consent, a marketing opt-in is skipped. Only a question none of them knows is worth a model call.
 *
 * Ported from Overture `0f52307d:src/server/catalog/question-rules.ts` and trimmed to the kinds the desktop
 * pipeline uses (the Overture target/derived kinds belong to its matching service).
 */

import type { QuestionMapping } from "./mapping.ts";

/** One rule: the text it matches and what the question is. */
export interface QuestionRule {
  pattern: RegExp;
  mapping: QuestionMapping;
}

const fact = (factKey: string): QuestionMapping => ({ kind: "fact", factKey });

const SKIP: QuestionMapping = { kind: "skip", factKey: null };

const CONSENT: QuestionMapping = { kind: "consent", factKey: null };

const OPEN_TEXT: QuestionMapping = { kind: "open_text", factKey: null };

const UNKNOWN: QuestionMapping = { kind: "unknown", factKey: null };

/** A board's own editing template, such as an unfilled `_____` blank. */
const TEMPLATE_MARKERS: readonly RegExp[] = [
  /_{2,}/u,
  /\boptional to include\b/u,
  /\bplaceholder\b/u,
  /\btbd\b|\bto be (?:confirmed|determined)\b/u,
  /\bxxx+\b/u,
  /\{\{\s*[\p{L}\p{N}_]+\s*\}\}/u,
];

/**
 * Whether a label still carries the board's editing template, so no answer should be attempted.
 * @param text The question text a board printed.
 * @returns True for a template leftover.
 */
export function isTemplateLeftover(text: string): boolean {
  return TEMPLATE_MARKERS.some((pattern) => pattern.test(text));
}

const SKIP_PATTERN =
  /\b(?:whatsapp|sms|text messages|marketing|newsletter|promotion|job alerts|talent pool|future opportunities|opt in|opt-in)\b/u;

/** A state, province or region question, which is never answered from the country fact. */
const STATE_OR_REGION_PATTERN =
  /\bstate\s*(?:\/|\s+or\s+)?\s*(?:province|territory)\b|^state$|^province$|^region$|\bprovince\b/u;

/**
 * A wider check for the same idea, used to stop a model or a saved bank answer from putting a country into a
 * state, province or region field even when the label is not one of the exact forms above.
 */
const STATE_OR_REGION_GUARD = /\b(?:state|province|region)\b/u;

const CONSENT_PATTERN =
  /\b(?:privacy|data processing|terms|acknowledge|acknowledgement|consent|double check|double-check|accuracy|accurate)\b/u;

/**
 * A block that describes an employer or a school rather than the person. The address, phone and website in a
 * work-history or education block belong to that employer or school; the person's own city, country and phone are
 * not those facts, so the question stays blank for the person to answer (`§2` rule 2).
 */
const ENTITY_BLOCK_PATTERN =
  /(?:work.?history|employment|employer|education|school|university|college|institution)/iu;

const ENTITY_CONTACT_PATTERN =
  /\b(?:city|town|country|state|province|region|county|zip|postal|postcode|address|phone|telephone|mobile|fax|website|url|e-?mail)\b/iu;

/**
 * A phone, email or website question about the company, not about the person. No saved fact describes an
 * employer's contact details, so answering with the person's own would be a wrong answer.
 */
const EMPLOYER_CONTACT_PATTERN =
  /\b(?:company|employer|business|office|work)(?:'s)?\s+(?:phone|telephone|mobile|fax|website|web ?site|url|e-?mail)\b/u;

/**
 * The rules, in order. The first match decides, so specific patterns come before general ones.
 */
export const QUESTION_RULES: readonly QuestionRule[] = [
  { pattern: /\b(?:birthday|date of birth)\b/u, mapping: SKIP },
  {
    pattern:
      /\bhow\s+(?:did|do|would)\s+you\s+(?:hear|heard|find\s+out|learn)\s+(?:about|of)\b/u,
    mapping: fact("how_did_you_hear"),
  },
  { pattern: /\b(?:legal|full)\s+name\b|^name$/u, mapping: fact("legal_name") },
  {
    pattern: /\b(?:first name|given name|forename|voornaam|vorname)\b/u,
    mapping: fact("legal_name"),
  },
  {
    pattern: /\b(?:last name|family name|surname|achternaam|nachname)\b/u,
    mapping: fact("legal_name"),
  },
  {
    pattern: /\b(?:e[-\s]?mail(?:adres)?|email address)\b/u,
    mapping: fact("email"),
  },
  {
    pattern: /\b(?:phone|mobile|telephone|telefoon)\b/u,
    mapping: fact("phone"),
  },
  { pattern: /\blinkedin\b/u, mapping: fact("linkedin_url") },
  { pattern: /\bgithub\b/u, mapping: fact("github_url") },
  {
    pattern: /\b(?:portfolio|personal website|website|blog|homepage)\b/u,
    mapping: fact("website_url"),
  },
  {
    pattern:
      /^address\s*(?:line)?\s*(?:2|two)$|^(?:apartment|apt|suite|unit)(?:\s*(?:number|no\.?|#))?$/u,
    mapping: fact("street_address_line2"),
  },
  {
    pattern: STATE_OR_REGION_PATTERN,
    mapping: fact("state_region"),
  },
  {
    pattern:
      /^(?:zip|postal|post\s*code|zip\s*code|postal\s*code|zip\s*postal(?:\s*code)?|postal\s*zip(?:\s*code)?)$/u,
    mapping: fact("postal_code"),
  },
  {
    pattern:
      /^(?:address\s*(?:line)?\s*(?:1|one)|street address|street|mailing address|home address|residential address|current address|full address|address)$/u,
    mapping: fact("street_address_line1"),
  },
  {
    pattern:
      /\b(?:city|town|where do you live|current location|currently located|woonplaats|plaats)\b|^location$/u,
    mapping: fact("current_city"),
  },
  {
    pattern:
      /\b(?:country where you (?:currently )?(?:reside|live)|current country|country of residence|country are you based)\b|^country$/u,
    mapping: fact("current_country"),
  },
  {
    pattern:
      /\b(?:current|present|most recent)\s+(?:company|employer|organisation|organization)\b|\b(?:company|employer) name\b/u,
    mapping: fact("current_employer"),
  },
  {
    pattern:
      /\b(?:current or previous|current or most recent|current|present|previous|most recent)\s+(?:job|role|position)\s+title\b|\b(?:job|role|position) title\b/u,
    mapping: fact("current_job_title"),
  },
  {
    pattern:
      /\b(?:notice period|notice required|how much notice|time until you can start)\b/u,
    mapping: fact("notice_period"),
  },
  {
    pattern:
      /\b(?:start date|earliest start|available to start|when can you start|start within)\b/u,
    mapping: fact("earliest_start"),
  },
  {
    pattern:
      /\b(?:salary|compensation|pay)\s+(?:expectation|expectations|requirement|requirements)\b/u,
    mapping: fact("salary_expectation"),
  },
  {
    pattern: /\b(?:desired|target|expected)\s+(?:salary|compensation|pay)\b/u,
    mapping: fact("salary_expectation"),
  },
  {
    pattern: /\b(?:relocat|willing to move|open to moving)\b/u,
    mapping: fact("willing_relocate"),
  },
  {
    pattern:
      /\b(?:years? (?:of )?(?:professional |relevant |industry )?experience|how many years|years.*experience)\b/u,
    mapping: fact("years_total"),
  },
  {
    pattern:
      /\b(?:highest (?:level of )?education|highest degree|education level|degree)\b/u,
    mapping: fact("degree_highest"),
  },
  {
    pattern: /\b(?:spoken )?languages? (?:do you speak|spoken|fluency)\b/u,
    mapping: fact("languages"),
  },
  { pattern: /\bsecurity clearance\b/u, mapping: fact("security_clearance") },
  {
    pattern: /\b(?:driver'?s? licen[cs]e|driving licen[cs]e)\b/u,
    mapping: fact("drivers_license"),
  },
  {
    // Citizenship is a legal status of its own, not a work-authorisation answer: filling it from `work_auth` told
    // an employer the person was on DACA. No fact key holds it, so the field stays blank and highlighted.
    pattern:
      /\bcitizenship\b|\bare you a (?:citizen|national)\b|\bcountry are you a citizen\b/u,
    mapping: UNKNOWN,
  },
  {
    pattern: /\bsponsor(?:ship)?\b|\bvisa\b/u,
    mapping: fact("sponsorship_required"),
  },
  {
    pattern:
      /\b(?:authoriz|authoris)(?:ed|ation)? to work\b|\b(?:right|eligible|eligibility|legally) to work\b|\b(?:work authori[sz]ation|work permit|work visa)\b|\bauthorized to work\b/u,
    mapping: fact("work_auth"),
  },
  {
    pattern: /\bgender\b/u,
    mapping: fact("eeo_gender"),
  },
  {
    pattern:
      /\b(?:gehaltsvorstellung|gehaltswunsch|bruttojahresgehalt|salary expectation|expected salary)\b/u,
    mapping: fact("salary_expectation"),
  },
  {
    pattern:
      /\b(?:kündigungsfrist|eintrittstermin|frühestmöglichen eintritt|notice period)\b/u,
    mapping: fact("notice_period"),
  },
  { pattern: /\b(?:race|ethnicity)\b/u, mapping: fact("eeo_race_ethnicity") },
  { pattern: /\b(?:hispanic|latino)\b/u, mapping: fact("eeo_hispanic_latino") },
  { pattern: /\bveteran\b/u, mapping: fact("eeo_veteran") },
  { pattern: /\bdisabilit(?:y|ies)\b/u, mapping: fact("eeo_disability") },
  {
    pattern:
      /\b(?:why do you want to work|why are you interested|what interests you about|what excites you about|tell us about yourself|tell us about a|describe|cover letter)\b/u,
    mapping: OPEN_TEXT,
  },
];

interface NameRule {
  pattern: RegExp;
  fact: string;
}

const FIELD_NAME_RULES: readonly NameRule[] = [
  { pattern: /^(?:first|given|forename)/u, fact: "legal_name" },
  { pattern: /^(?:last|family|surname)/u, fact: "legal_name" },
  { pattern: /^(?:full|legal)?_?name$/u, fact: "legal_name" },
  { pattern: /e_?mail/u, fact: "email" },
  { pattern: /phone|mobile/u, fact: "phone" },
  { pattern: /linkedin/u, fact: "linkedin_url" },
  { pattern: /github|portfolio|website/u, fact: "website_url" },
  { pattern: /address.*(?:2|two)/u, fact: "street_address_line2" },
  {
    pattern:
      /(?:^|[._\-\s])(?:state|province|region)(?:$|[._\-\s])|(?:state|province|region)(?:value|id|code)?$/u,
    fact: "state_region",
  },
  { pattern: /zip|postal/u, fact: "postal_code" },
  { pattern: /country/u, fact: "current_country" },
  { pattern: /city|location/u, fact: "current_city" },
  { pattern: /address|street/u, fact: "street_address_line1" },
  { pattern: /company|employer/u, fact: "current_employer" },
  { pattern: /job_?title|position_?title/u, fact: "current_job_title" },
];

/**
 * Folds a label the way every pattern in this module expects: lower case, no accents, single spaces.
 * @param text The label a form shows.
 * @returns The folded text.
 */
export function foldQuestionText(text: string): string {
  return text
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
}

/**
 * Whether a label names a state, province or region, so it may never take the country fact.
 * @param text The question text.
 * @returns True for a state or region question.
 */
export function isStateOrRegionQuestion(text: string): boolean {
  return STATE_OR_REGION_GUARD.test(foldQuestionText(text));
}

/**
 * Maps a question from its label and control name, with no model involved.
 * @param label The question text.
 * @param fieldName The control name, used only when the label carries no meaning.
 * @returns The mapping, or null when no rule knows this question.
 */
export function mapQuestionByRules(
  label: string,
  fieldName: string,
): QuestionMapping | null {
  const folded = foldQuestionText(label);

  if (SKIP_PATTERN.test(folded)) {
    return SKIP;
  }

  if (EMPLOYER_CONTACT_PATTERN.test(folded)) {
    return UNKNOWN;
  }

  if (
    ENTITY_BLOCK_PATTERN.test(fieldName) &&
    ENTITY_CONTACT_PATTERN.test(folded)
  ) {
    return UNKNOWN;
  }

  for (const rule of QUESTION_RULES) {
    if (rule.pattern.test(folded)) {
      return rule.mapping;
    }
  }

  if (CONSENT_PATTERN.test(folded)) {
    return CONSENT;
  }

  const name = fieldName.toLowerCase();

  for (const rule of FIELD_NAME_RULES) {
    if (rule.pattern.test(name)) {
      return fact(rule.fact);
    }
  }

  return null;
}

/**
 * The built-in catalog: questions whose wording the rules cannot read but which recur on real ATS forms.
 * A catalog hit is deterministic and free, exactly like a rule.
 */
export const QUESTION_CATALOG: readonly QuestionRule[] = [
  {
    pattern:
      /\b(?:if a colleague referred you|referrer|referral (?:name|code)|who referred you)\b/u,
    mapping: SKIP,
  },
  {
    pattern: /\b(?:do you have a linkedin|linkedin profile|linkedin url)\b/u,
    mapping: fact("linkedin_url"),
  },
  {
    pattern: /\b(?:share your portfolio|work samples|portfolio link)\b/u,
    mapping: fact("website_url"),
  },
  {
    pattern:
      /\b(?:do you require relocation assistance|relocation assistance)\b/u,
    mapping: SKIP,
  },
  {
    pattern: /\b(?:pronouns?)\b/u,
    mapping: SKIP,
  },
  {
    pattern:
      /\b(?:anything else we should know|anything else you would like us to know)\b/u,
    mapping: OPEN_TEXT,
  },
  {
    pattern: /\b(?:how did you learn about this (?:role|job|position))\b/u,
    mapping: fact("how_did_you_hear"),
  },
];

/**
 * Looks a question up in the built-in catalog.
 * @param label The question text.
 * @returns The mapping, or null when the catalog does not know it.
 */
export function lookupCatalog(label: string): QuestionMapping | null {
  const folded = foldQuestionText(label);

  for (const entry of QUESTION_CATALOG) {
    if (entry.pattern.test(folded)) {
      return entry.mapping;
    }
  }

  return null;
}

/** A question the rules and catalog both refuse, kept for callers that want the explicit verdict. */
export const UNKNOWN_MAPPING: QuestionMapping = UNKNOWN;
