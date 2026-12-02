/**
 * The anti-slop check for generated letters and "why us" answers (`docs/SPEC.md` §8 step 5).
 *
 * A model that writes fluent prose drifts into the same tells: the "not X, but Y" reveal, three-item negation
 * runs, stock phrases, inflated claims, forced adjective triads, dashes used as drama, and a short wistful
 * closing line. They read as machine-written, and Overture ships no letter that fails this check: an optional
 * field stays blank and a required one asks the user.
 *
 * The rules are deliberately narrow. A finding blocks the letter, so a false positive costs a blank field,
 * never a wrong claim.
 */

/** One way a piece of generated text reads as machine-written. */
export interface AntiSlopFinding {
  rule: string;
  /** The offending sentence and the phrase that matched it, so a log line needs no whole letter. */
  detail: string;
}

const STOCK_PHRASES: readonly string[] = [
  "passionate",
  "passion for",
  "leverage",
  "leveraging",
  "synergy",
  "synergies",
  "delve",
  "tapestry",
  "seamless",
  "seamlessly",
  "robust",
  "dynamic",
  "innovative",
  "holistic",
  "spearhead",
  "utilize",
  "utilizing",
  "foster",
  "fostering",
  "landscape",
  "journey",
  "excited to",
  "thrilled",
  "unlock",
  "unlocking",
  "empower",
  "empowering",
  "go-getter",
  "move the needle",
  "deep dive",
  "thought leader",
  "results-driven",
  "detail-oriented",
  "self-starter",
  "team player",
  "fast-paced environment",
  "hit the ground running",
  "take it to the next level",
];

const INFLATED_CLAIMS: readonly string[] = [
  "cutting-edge",
  "world-class",
  "unparalleled",
  "unmatched",
  "revolutionary",
  "best-in-class",
  "perfect fit",
  "dream role",
  "dream job",
  "once-in-a-lifetime",
  "second to none",
  "expert in everything",
  "unique opportunity",
  "transformative",
  "game-changer",
  "game changer",
  "groundbreaking",
];

const CLOSER_CLICHES: readonly string[] = [
  "the rest is history",
  "that is it",
  "that's it",
  "simple as that",
  "the choice is yours",
  "over to you",
  "your move",
  "the possibilities are endless",
  "let's talk",
  "let us talk",
  "let's build something",
  "i am ready",
  "i'm ready",
  "and that is that",
  "full stop",
  "period",
];

const NOT_X_BUT_Y =
  /\bnot (?:just|only|merely|simply)\b[^.!?]{0,80}\b(?:but|it(?:'s| is))\b/iu;

const NEGATION_LIST =
  /\bno \w+(?:[ -]\w+)?,\s*no \w+(?:[ -]\w+)?,\s*(?:and\s+)?no \w+/iu;

const FORCED_TRIAD =
  /\b(?:i am|i'm|we are|we're)\s+\w+,\s+\w+,\s+(?:and\s+|or\s+)?\w+\b/iu;

const DRAMATIC_DASH = /[—–]/u;

function sentenceParts(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function phraseFinding(
  rule: string,
  sentence: string,
  phrases: readonly string[],
): AntiSlopFinding | null {
  const lower = sentence.toLowerCase();
  const found = phrases.find((phrase) => lower.includes(phrase));

  if (found === undefined) {
    return null;
  }

  return { rule, detail: `"${found}" in "${sentence}"` };
}

/**
 * Lists every anti-slop rule a piece of generated text breaks.
 * @param text The assembled letter or answer.
 * @returns One finding per broken rule and sentence, or an empty list when the text passes.
 */
export function antiSlopFindings(text: string): AntiSlopFinding[] {
  if (text.trim() === "") {
    return [{ rule: "empty", detail: "the letter is empty" }];
  }

  const findings: AntiSlopFinding[] = [];
  const sentences = sentenceParts(text);

  for (const sentence of sentences) {
    const stock = phraseFinding("stock-phrase", sentence, STOCK_PHRASES);

    if (stock !== null) {
      findings.push(stock);
    }

    const inflated = phraseFinding("inflation", sentence, INFLATED_CLAIMS);

    if (inflated !== null) {
      findings.push(inflated);
    }

    if (NOT_X_BUT_Y.test(sentence)) {
      findings.push({ rule: "not-x-but-y", detail: `in "${sentence}"` });
    }

    if (NEGATION_LIST.test(sentence)) {
      findings.push({ rule: "negation-list", detail: `in "${sentence}"` });
    }

    if (FORCED_TRIAD.test(sentence)) {
      findings.push({ rule: "forced-triad", detail: `in "${sentence}"` });
    }

    if (DRAMATIC_DASH.test(sentence)) {
      findings.push({ rule: "dash-punctuation", detail: `in "${sentence}"` });
    }
  }

  const last = sentences.at(-1);

  if (last !== undefined) {
    const lower = last.toLowerCase().replace(/[.!?]+$/u, "");
    const closer = CLOSER_CLICHES.find((cliche) => lower === cliche);

    if (closer !== undefined) {
      findings.push({
        rule: "one-line-closer",
        detail: `"${closer}" ends the letter`,
      });
    }
  }

  return findings;
}

/**
 * Whether generated text passes every anti-slop rule, and may therefore reach a form.
 * @param text The assembled letter or answer.
 * @returns True when the text has no findings.
 */
export function passesAntiSlop(text: string): boolean {
  return antiSlopFindings(text).length === 0;
}
