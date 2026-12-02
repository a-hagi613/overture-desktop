/**
 * The engine's version, and the User-Agent every request to FreeHire sends (`docs/SPEC.md` §7.1).
 *
 * The desktop app identifies itself as `Overture/<version>` so FreeHire can see a person's own tool rather than an
 * anonymous scraper. One constant, read by the client and checked against `package.json` by the tests, so a release
 * bump cannot leave the header behind.
 */

/** The release version the engine reports; it matches `package.json`'s `version`. */
export const OVERTURE_VERSION = "0.1.0";

/**
 * The User-Agent header value.
 * @param version The version to report; defaults to {@link OVERTURE_VERSION}.
 * @returns `Overture/<version>`.
 */
export function overtureUserAgent(version: string = OVERTURE_VERSION): string {
  return `Overture/${version}`;
}
