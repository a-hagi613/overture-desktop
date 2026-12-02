/**
 * Turning a saved fact into a value a specific form field accepts (`docs/SPEC.md` §8 step 4).
 *
 * The form decides the shape of an answer. A yes/no select accepts "Yes" or "No"; a text field accepts the
 * fact as saved; a select for a notice period accepts only the options it lists. When no option matches, the
 * answer is nothing: the engine never picks an option the form did not offer.
 */

import type { FormField } from "./form.ts";

const YES_WORDS = new Set(["yes", "y", "true", "1", "i do"]);

const NO_WORDS = new Set(["no", "n", "false", "0", "i do not"]);

function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
}

function namePart(label: string, value: string): string | null {
  const folded = fold(label);

  const parts = value
    .trim()
    .split(/\s+/u)
    .filter((part) => part !== "");

  if (parts.length === 0) {
    return null;
  }

  if (!/\b(?:name|surname|vorname|nachname)\b/u.test(folded)) {
    return value.trim();
  }

  if (/\b(?:first|given|forename|vorname)\b/u.test(folded)) {
    return parts[0] ?? null;
  }

  if (/\b(?:last|family|surname|nachname)\b/u.test(folded)) {
    return parts.at(-1) ?? null;
  }

  return value.trim();
}

/**
 * Picks the form's own option for a fact value.
 *
 * An exact match wins; a yes/no fact matches the form's yes or no option; a fact that states more than one option
 * offers (and that states no second option) also wins. One direction only: an option that adds anything the fact
 * does not say is never picked, because a longer option is a stronger claim — "authorized to work" must not become
 * "under DACA" or "for any employer". Anything else is null, because inventing an option would be inventing an
 * answer.
 *
 * @param options The options the field offers, in page order.
 * @param value The saved value.
 * @returns The option text, or null when the form cannot represent the value.
 */
export function chooseOption(
  options: readonly string[],
  value: string,
): string | null {
  const wanted = fold(value);

  if (wanted === "") {
    return null;
  }

  for (const option of options) {
    if (fold(option) === wanted) {
      return option;
    }
  }

  const yes = YES_WORDS.has(wanted);
  const no = NO_WORDS.has(wanted);

  if (yes || no) {
    const word = yes ? "yes" : "no";

    // Only a yes/no that starts the option counts, and only when the field offers one such option: a form with
    // "No" and "No, I prefer not to say" states two different things and neither is picked for the person.
    const matches = options.filter((option) => {
      const folded = fold(option);

      return (
        folded.split(" ")[0] === word ||
        (yes ? YES_WORDS.has(folded) : NO_WORDS.has(folded))
      );
    });

    if (matches.length === 1) {
      return matches[0] ?? null;
    }
  }

  const candidates = options.filter((option) => wanted.includes(fold(option)));

  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/**
 * Formats one saved fact for one field.
 * @param input The field, the fact key and the saved value.
 * @returns The value the field should receive, or null when the field cannot take it.
 */
export function formatFactValue(input: {
  field: FormField;
  factKey: string;
  value: string;
}): string | null {
  const { field, factKey, value } = input;
  const trimmed = value.trim();

  if (trimmed === "") {
    return null;
  }

  if (factKey === "legal_name") {
    return namePart(field.label, trimmed);
  }

  if (field.options.length > 0) {
    return chooseOption(field.options, trimmed);
  }

  if (field.fieldType === "number") {
    const numeric = /-?\d[\d,.\s]*/u.exec(trimmed)?.[0] ?? "";
    const cleaned = numeric.replaceAll(/[^\d.-]/gu, "");

    if (cleaned === "" || cleaned === "-" || cleaned === ".") {
      return null;
    }

    return cleaned;
  }

  if (field.fieldType === "url" && !/^https?:\/\//iu.test(trimmed)) {
    return `https://${trimmed}`;
  }

  return trimmed;
}
