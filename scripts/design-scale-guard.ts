/**
 * The design-scale guard: every text element uses one of the nine Ember typography tokens, and spacing stays on the
 * 4px scale (`DESIGN.md` §3–§4). An arbitrary `text-[28px]` or `p-[13px]` is caught here before it ships.
 *
 * Ported from Overture `0f52307d:scripts/design-scale-guard.ts`, repointed at `web/src`. It is deliberately not wired
 * into `bun run verify` yet: existing screens still use raw sizes, so the check would fail on `main`. Run it with
 * `bun run scripts/design-scale-guard.ts` while migrating a screen.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const OFF_SCALE_DESIGN_TOKEN =
  /\b(?:(?:text|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap)-\[\d+(?:\.\d+)?(?:px|rem)(?:_\d+(?:\.\d+)?(?:px|rem))*\](?![\w-])|text-(?:lg|[2-9]?xl)\b)/u;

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

const SOURCE_FILE = /\.(?:css|tsx?)$/u;

if (import.meta.main) {
  const source = join(process.cwd(), "web", "src");

  const files = readdirSync(source, { encoding: "utf8", recursive: true })
    .filter((entry) => SOURCE_FILE.test(entry))
    .toSorted();

  const findings = files.flatMap((entry) =>
    findOffScaleDesignTokens(
      join("web", "src", entry),
      readFileSync(join(source, entry), "utf8"),
    ),
  );

  for (const finding of findings) {
    process.stderr.write(`design-scale: ${finding}\n`);
  }

  if (findings.length > 0) {
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `design-scale: ${String(files.length)} source files on the nine tokens\n`,
    );
  }
}
