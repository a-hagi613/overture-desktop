/**
 * The password the engine creates for a Workday or SuccessFactors tenant account (`docs/SPEC.md` §12.1).
 *
 * The user never sees or types it: the engine generates it once, stores it encrypted in `ats_accounts` (§14.1)
 * and signs in with it on later submissions. Sixteen characters, with at least one lowercase, one uppercase, one
 * digit and one symbol, so a tenant's own strength rule accepts it. The symbol is required because Workday tenants
 * may demand a special character (`docs/design/workday-sf-accounts.md` §5); the set avoids glyphs a tenant prints
 * alike. Every character is drawn from the OS CSPRNG.
 */

/**
 * Every character in a code-point range, minus the ones a tenant prints ambiguously.
 *
 * @param from The first code point.
 * @param to The last code point.
 * @param skip The characters to leave out.
 * @returns The characters, in order.
 */
function rangeOf(from: string, to: string, skip: string) {
  const end = to.codePointAt(0) ?? 0;
  const characters: string[] = [];

  for (let code = from.codePointAt(0) ?? 0; code <= end; code += 1) {
    const character = String.fromCodePoint(code);

    if (!skip.includes(character)) {
      characters.push(character);
    }
  }

  return characters.join("");
}

/** The characters a generated password may use; no `0`/`O`/`1`/`l`/`I`, which a tenant prints alike. */
const LOWER = rangeOf("a", "z", "ilo");
const UPPER = rangeOf("A", "Z", "IJO");
const DIGITS = rangeOf("2", "9", "");

/**
 * The symbols a tenant may require (`docs/design/workday-sf-accounts.md` §5).
 *
 * The set stays inside characters every tenant's own rules accept, and leaves out glyphs a printed password makes
 * ambiguous. It is ordered as printed in the design so a code search finds the same set.
 */
const SYMBOLS = "!@#$%^&*-_=+?";

const PASSWORD_ALPHABET = `${LOWER}${UPPER}${DIGITS}${SYMBOLS}`;

/** The length §12.1 asks for. */
export const ACCOUNT_PASSWORD_LENGTH = 16;

/** At least one of each: a tenant that demands a class rejects a password without it. */
const REQUIRED_GROUPS = [LOWER, UPPER, DIGITS, SYMBOLS] as const;

/** A source of uniform random bytes; tests pass a scripted one. */
export type RandomBytes = (count: number) => Uint8Array;

/**
 * Draws one unbiased index in `[0, size)` from the byte source, rejecting the tail a modulo would skew.
 *
 * @param random The byte source.
 * @param size The alphabet size.
 * @returns The index.
 */
function unbiasedIndex(random: RandomBytes, size: number): number {
  const limit = Math.floor(256 / size) * size;
  let byte = random(1)[0] ?? 0;

  while (byte >= limit) {
    byte = random(1)[0] ?? 0;
  }

  return byte % size;
}

const pick = (random: RandomBytes, alphabet: string) =>
  alphabet[unbiasedIndex(random, alphabet.length)] ?? "";

/**
 * Generates one tenant account password.
 *
 * @param random The byte source; the engine passes `randomBytes` from `node:crypto`.
 * @returns A 16-character password with a lowercase, an uppercase, a digit and a symbol.
 */
export function generateAccountPassword(random: RandomBytes): string {
  const required = REQUIRED_GROUPS.map((group) => pick(random, group));

  const rest = Array.from(
    { length: ACCOUNT_PASSWORD_LENGTH - required.length },
    () => pick(random, PASSWORD_ALPHABET),
  );

  const characters = [...required, ...rest];

  // Fisher-Yates under the same source, so the required characters are not always the first three.
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swap = unbiasedIndex(random, index + 1);
    const held = characters[index] ?? "";

    characters[index] = characters[swap] ?? "";
    characters[swap] = held;
  }

  return characters.join("");
}
