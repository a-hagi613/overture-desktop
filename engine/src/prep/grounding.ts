/**
 * Grounding for generated application text (`docs/SPEC.md` §8 step 5).
 *
 * Every sentence a language model writes must cite the resume lines that support it. `groundClaims` deletes any
 * sentence whose citation does not actually contain its numbers, dates, employers, technologies or claim verbs,
 * and deletes an uncited sentence the moment it states a fact. The letter that survives can only repeat what the
 * resume says, which is why a fabricated achievement never reaches an employer.
 *
 * Ported from Overture `0f52307d:src/server/pipeline/grounding.ts`.
 */

/** One numbered line of the resume text a letter may cite. */
export interface ResumeLine {
  id: string;
  text: string;
}

/** One generated sentence and the resume lines it claims to rest on. */
export interface Claim {
  text: string;
  resumeLineIds: string[];
}

/** What grounds a claim beyond its citations: the employers a sentence may not invent. */
export interface GroundingContext {
  employers: readonly string[];
}

const NUMBER = /\d[\d.,]*/gu;
const YEAR = /\b(?:19|20)\d{2}\b/gu;

const NUMBER_WORDS: ReadonlySet<string> = new Set([
  "eight",
  "eighteen",
  "eighty",
  "eleven",
  "fifteen",
  "fifty",
  "five",
  "forty",
  "four",
  "fourteen",
  "hundred",
  "nine",
  "nineteen",
  "ninety",
  "one",
  "seven",
  "seventeen",
  "seventy",
  "six",
  "sixteen",
  "sixty",
  "ten",
  "thirteen",
  "thirty",
  "three",
  "thousand",
  "twelve",
  "twenty",
  "two",
]);

const MONTHS: ReadonlySet<string> = new Set([
  "april",
  "august",
  "december",
  "february",
  "january",
  "july",
  "june",
  "march",
  "may",
  "november",
  "october",
  "september",
]);

const TECHNOLOGIES: ReadonlySet<string> = new Set([
  "airflow",
  "angular",
  "ansible",
  "aws",
  "azure",
  "bash",
  "bigquery",
  "c#",
  "c++",
  "cassandra",
  "clojure",
  "css",
  "django",
  "docker",
  "dynamodb",
  "elasticsearch",
  "elixir",
  "erlang",
  "express",
  "flask",
  "gcp",
  "git",
  "github",
  "golang",
  "graphql",
  "grpc",
  "hadoop",
  "haskell",
  "html",
  "java",
  "javascript",
  "jenkins",
  "kafka",
  "kotlin",
  "kubernetes",
  "linux",
  "mongodb",
  "mysql",
  "nestjs",
  "nginx",
  "node",
  "openai",
  "oracle",
  "php",
  "postgres",
  "postgresql",
  "python",
  "rabbitmq",
  "rails",
  "react",
  "redis",
  "rest",
  "ruby",
  "rust",
  "scala",
  "snowflake",
  "spark",
  "spring",
  "sql",
  "sqlite",
  "swift",
  "terraform",
  "typescript",
  "vue",
  "webpack",
]);

const CLAIM_WORDS: readonly RegExp[] = [
  /\bautomat(?:ed|ing)\b/u,
  /\bbuilt\b/u,
  /\bcreat(?:ed|ing)\b/u,
  /\bdeliver(?:ed|ing)\b/u,
  /\bdesigned\b/u,
  /\bdevelop(?:ed|ing)\b/u,
  /\bimplement(?:ed|ing)\b/u,
  /\bimproved\b/u,
  /\b(?:increased|reduced)\b/u,
  /\blaunch(?:ed|ing)\b/u,
  /\bmaintain(?:ed|ing)\b/u,
  /\bmigrat(?:ed|ing)\b/u,
  /\boptimi[sz](?:ed|ing)\b/u,
  /\brefactor(?:ed|ing)\b/u,
  /\bscal(?:ed|ing)\b/u,
  /\barchitect(?:ed|ure)?\b/u,
  /\bdirector\b/u,
  /\bexpert(?:ise)?\b/u,
  /\bfounded\b/u,
  /\bheaded\b/u,
  /\b(?:led|lead|leading|leader)\b/u,
  /\b(?:managed|manager|managing|management)\b/u,
  /\bmentor(?:ed|ing)?\b/u,
  /\b(?:owned|owner|owning)\b/u,
  /\bprincipal\b/u,
  /\bsenior\b/u,
  /\bstaff\b/u,
];

const ORGANISATION =
  /\b[A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4}\s+(?:Analytics|Bank|College|Corp(?:oration)?|Group|Inc|LLC|Labs|Ltd|Media|Solutions|Studios|Systems|Technologies|Technology|University)\b/gu;

const WORD = /[\p{L}\p{N}+#][\p{L}\p{N}+#.'-]*/gu;

function normalizeNumber(value: string): string {
  return value.replaceAll(",", "").replaceAll(/\.$/gu, "");
}

function numbersIn(value: string): string[] {
  return (value.match(NUMBER) ?? []).map((number) =>
    normalizeNumber(number.replaceAll(/[.,]+$/gu, "")),
  );
}

function words(value: string): string[] {
  return (value.match(WORD) ?? []).map((word) =>
    word.toLowerCase().replaceAll(/[.'-]+$/gu, ""),
  );
}

function containsEmployer(lineText: string, employer: string): boolean {
  return lineText.toLowerCase().includes(employer.trim().toLowerCase());
}

function claimSupported(
  claim: Claim,
  cited: string,
  context: GroundingContext,
): boolean {
  const lower = claim.text.toLowerCase();
  const citedLower = cited.toLowerCase();
  const citedWords = words(cited);
  const lineNumbers = new Set(numbersIn(cited));

  for (const number of numbersIn(claim.text)) {
    if (!lineNumbers.has(number)) {
      return false;
    }
  }

  for (const year of claim.text.match(YEAR) ?? []) {
    if (!cited.includes(year)) {
      return false;
    }
  }

  for (const word of words(claim.text)) {
    if (!NUMBER_WORDS.has(word) && !MONTHS.has(word)) {
      continue;
    }

    if (!citedWords.includes(word)) {
      return false;
    }
  }

  for (const employer of context.employers) {
    if (
      containsEmployer(lower, employer) &&
      !containsEmployer(citedLower, employer)
    ) {
      return false;
    }
  }

  for (const match of claim.text.matchAll(ORGANISATION)) {
    if (!citedLower.includes(match[0].toLowerCase())) {
      return false;
    }
  }

  for (const word of words(claim.text)) {
    if (TECHNOLOGIES.has(word) && !citedWords.includes(word)) {
      return false;
    }
  }

  for (const pattern of CLAIM_WORDS) {
    if (pattern.test(lower) && !pattern.test(citedLower)) {
      return false;
    }
  }

  return true;
}

function hasClaim(claim: string, context: GroundingContext): boolean {
  const lower = claim.toLowerCase();

  if (numbersIn(claim).length > 0) {
    return true;
  }

  for (const word of words(claim)) {
    if (NUMBER_WORDS.has(word) || MONTHS.has(word) || TECHNOLOGIES.has(word)) {
      return true;
    }
  }

  if ((claim.match(ORGANISATION) ?? []).length > 0) {
    return true;
  }

  if (context.employers.some((employer) => containsEmployer(lower, employer))) {
    return true;
  }

  return CLAIM_WORDS.some((pattern) => pattern.test(lower));
}

/**
 * Keeps the claims a reader can trace back to the resume.
 *
 * A claim that cites no line survives only when it states nothing checkable, such as "I would like to join your
 * team". A claim that cites a line must have every number, year, employer, organisation and technology inside
 * the cited text, and its citation must name a line this resume has.
 *
 * @param claims The sentences a model wrote.
 * @param lines The resume lines, numbered by `resumeLines`.
 * @param context The employers the resume names, so a sentence cannot invent one.
 * @returns The claims that are fully supported, in their original order.
 */
export function groundClaims(
  claims: readonly Claim[],
  lines: readonly ResumeLine[],
  context: GroundingContext,
): Claim[] {
  const byId = new Map(lines.map((line) => [line.id, line.text]));

  return claims.filter((claim) => {
    if (claim.text.trim() === "") {
      return false;
    }

    if (claim.resumeLineIds.length === 0) {
      return !hasClaim(claim.text, context);
    }

    const citedLines: string[] = [];

    for (const id of claim.resumeLineIds) {
      const line = byId.get(id);

      if (line === undefined) {
        return false;
      }

      citedLines.push(line);
    }

    return claimSupported(claim, citedLines.join("\n"), context);
  });
}

/**
 * Numbers each non-empty line of resume text, so a letter can cite `L4` and the reader can find it.
 * @param text The resume text, one line per line.
 * @returns The numbered lines, in reading order.
 */
export function resumeLines(text: string): ResumeLine[] {
  const numbered: ResumeLine[] = [];
  const raw = text.split(/\r?\n/u);

  for (const line of raw) {
    const trimmed = line.trim();

    if (trimmed !== "") {
      numbered.push({ id: `L${String(numbered.length + 1)}`, text: trimmed });
    }
  }

  return numbered;
}

/**
 * One line of resume text by its citation id.
 * @param lines The numbered resume lines.
 * @param id The citation id, such as `L3`.
 * @returns The line's text, or null when the resume has no such line.
 */
export function resumeLineText(
  lines: readonly ResumeLine[],
  id: string,
): string | null {
  const found = lines.find((line) => line.id === id);

  return found === undefined ? null : found.text;
}

/**
 * Counts the words of a piece of text the way a word limit does, ignoring extra spaces.
 * @param text The text.
 * @returns The number of non-empty words.
 */
export function wordCount(text: string): number {
  return text.split(/\s+/u).filter((word) => word !== "").length;
}

/**
 * Keeps whole sentences, in order, until the next one would exceed the word budget.
 * @param sentences The sentences to fit.
 * @param limit The maximum number of words.
 * @returns The sentences that fit.
 */
export function fitSentences(
  sentences: readonly string[],
  limit: number,
): string[] {
  const kept: string[] = [];
  let total = 0;

  for (const sentence of sentences) {
    const count = wordCount(sentence);

    if (total + count > limit) {
      return kept;
    }

    kept.push(sentence);
    total += count;
  }

  return kept;
}
