/**
 * The design-scale guard: every text element uses one of the nine Ember typography tokens, and spacing stays on the
 * 4px scale (`DESIGN.md` §3–§4). An arbitrary `text-[28px]`, a `p-[13px]` or a raw `font-size: 1.15rem` in a
 * server-rendered page is caught here before it ships.
 *
 * Ported from Overture `0f52307d:scripts/design-scale-guard.ts`, repointed at the two surfaces this app draws:
 * `web/src`, where Tailwind utilities live, and `server/src`, where the landing, download, account and sign-in
 * outcome pages carry their own inline CSS. The server pages read the token custom properties that
 * `server/src/design-tokens.ts` mirrors from `DESIGN.md` §3–§4, so a literal size in a stylesheet is always a
 * finding. It runs in `bun run verify` (`scripts/verify.ts`), so a raw size or an off-scale spacing value fails the
 * gate.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const OFF_SCALE_DESIGN_TOKEN =
  /\b(?:(?:text|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap)-\[\d+(?:\.\d+)?(?:px|rem)(?:_\d+(?:\.\d+)?(?:px|rem))*\](?![\w-])|text-(?:lg|[2-9]?xl)\b)/u;

/**
 * A hand-written CSS declaration that sets type or spacing from a literal instead of an Ember token: a raw
 * `font-size`, `font` shorthand, `line-height`, `letter-spacing`, or a padding, margin, gap or inset value with a
 * unit. `var(--text-*)` and `var(--space-*)` references, zeroes and layout widths (`max-width`, `min-height`,
 * radii, border widths) are not type or spacing on the 4px grid, so they stay allowed.
 */
const TOKEN_PROPERTY =
  /^(?:font|font-size|line-height|letter-spacing|padding|margin|gap|row-gap|column-gap|inset)(?:-(?:top|right|bottom|left|inline|block|start|end))?$/u;

const LITERAL_SIZE = /\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|pt)\b/iu;

const DECLARATION =
  /(?<![-\w])(?<property>[a-z][a-z-]*)\s*:\s*(?<value>[^;{}]+)/giu;

/**
 * The first off-scale utility in a string, if any.
 * @param text A class list, a template literal, or one line of a stylesheet.
 * @returns The offending utility, or null when every token is on the scale.
 */
export function findOffScaleDesignToken(text: string): string | null {
  return OFF_SCALE_DESIGN_TOKEN.exec(text)?.[0] ?? null;
}

/**
 * Every off-scale utility in one file, with its 1-based line.
 * @param path The repository-relative path, used in the finding.
 * @param text The file as UTF-8 text.
 * @returns One finding per off-scale utility.
 */
export function findOffScaleDesignTokens(path: string, text: string): string[] {
  const findings: string[] = [];

  for (const [index, line] of text.split(/\r?\n/u).entries()) {
    for (const match of line.matchAll(
      new RegExp(OFF_SCALE_DESIGN_TOKEN, "gu"),
    )) {
      findings.push(`${path}:${String(index + 1)}: ${match[0]}`);
    }
  }

  return findings;
}

/**
 * Every raw type or spacing declaration in a hand-written stylesheet, with its 1-based line.
 * @param path The repository-relative path, used in the finding.
 * @param text The file as UTF-8 text.
 * @returns One finding per raw declaration.
 */
export function findRawSizeDeclarations(path: string, text: string): string[] {
  const findings: string[] = [];

  for (const match of text.matchAll(new RegExp(DECLARATION, "gu"))) {
    const property = (match.groups?.["property"] ?? "").toLowerCase();
    const value = (match.groups?.["value"] ?? "").trim();

    if (!TOKEN_PROPERTY.test(property)) {
      continue;
    }

    const literal =
      property === "line-height"
        ? /\d/u.test(value) && !value.includes("var(")
        : LITERAL_SIZE.test(value);

    if (!literal) {
      continue;
    }

    const line = text.slice(0, match.index).split("\n").length;

    findings.push(`${path}:${String(line)}: ${property}: ${value}`);
  }

  return findings;
}

const SOURCE_FILE = /\.(?:css|tsx?)$/u;

const WEB_SOURCE = join(process.cwd(), "web", "src");
const SERVER_SOURCE = join(process.cwd(), "server", "src");

/**
 * Every UTF-8 source file under one directory, recursive and sorted.
 * @param directory The absolute directory to walk.
 * @returns Repository-style relative entries, root-relative to the directory's parent.
 */
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { encoding: "utf8", recursive: true })
    .filter((entry) => SOURCE_FILE.test(entry))
    .toSorted();
}

if (import.meta.main) {
  const webFiles = sourceFiles(WEB_SOURCE);
  const serverFiles = sourceFiles(SERVER_SOURCE);

  const findings = [
    ...webFiles.flatMap((entry) =>
      findOffScaleDesignTokens(
        join("web", "src", entry),
        readFileSync(join(WEB_SOURCE, entry), "utf8"),
      ),
    ),
    ...serverFiles.flatMap((entry) =>
      findRawSizeDeclarations(
        join("server", "src", entry),
        readFileSync(join(SERVER_SOURCE, entry), "utf8"),
      ),
    ),
  ];

  for (const finding of findings) {
    process.stderr.write(`design-scale: ${finding}\n`);
  }

  if (findings.length > 0) {
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `design-scale: ${String(webFiles.length)} web and ${String(serverFiles.length)} server source files on the Ember tokens\n`,
    );
  }
}
