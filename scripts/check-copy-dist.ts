/**
 * The copy guard for the built bundle: a canvas annotation ("Figure 3", "artboard 2", "§ …") must never ship to a
 * person. Overture `0f52307d:scripts/check-copy-dist.ts` greps its `dist`; this port greps `web/dist`.
 *
 * `web/dist` is a build artifact (gitignored), so when it is absent the check reports a clean skip instead of failing:
 * `bun run verify` never builds, and every built bundle is still checked by whoever builds one. Run it with
 * `bun run scripts/check-copy-dist.ts` after `bun run dev` or a production build.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

/** Strings that may match an annotation pattern and still ship, each with the reason it is product copy. */
export const ANNOTATION_ALLOWLIST: readonly { reason: string; text: string }[] =
  [];

const ANNOTATION =
  /\bfig(?:ure)?\.?\s*\d|\bfolio\b|§|\bartboard\b|\bboard note\b/giu;

const BUNDLE_FILE = /\.(?:css|html|js)$/u;

export interface CanvasAnnotationFinding {
  readonly path: string;
  readonly match: string;
  readonly around: string;
}

function allowlisted(around: string): boolean {
  return ANNOTATION_ALLOWLIST.some((entry) => around.includes(entry.text));
}

/**
 * Finds canvas annotations in one bundle file's text.
 * @param path The repository-relative path, used in the finding.
 * @param text The file as UTF-8 text.
 * @returns One finding per annotation, with the copy around it for a reader to act on.
 */
export function findCanvasAnnotations(
  path: string,
  text: string,
): CanvasAnnotationFinding[] {
  const findings: CanvasAnnotationFinding[] = [];

  for (const match of text.matchAll(ANNOTATION)) {
    const start = Math.max(0, match.index - 60);
    const around = text.slice(start, match.index + match[0].length + 60);

    if (!allowlisted(around)) {
      findings.push({ path, match: match[0], around });
    }
  }

  return findings;
}

/**
 * Finds canvas annotations across a built bundle.
 * @param files Every built file with its text.
 * @returns Every annotation that would ship.
 */
export function findBundleAnnotationProblems(
  files: readonly { path: string; text: string }[],
): CanvasAnnotationFinding[] {
  return files.flatMap((file) => findCanvasAnnotations(file.path, file.text));
}

if (import.meta.main) {
  const dist = join(process.cwd(), "web", "dist");

  if (existsSync(dist)) {
    const files = readdirSync(dist, { encoding: "utf8", recursive: true })
      .filter((entry) => BUNDLE_FILE.test(entry))
      .map((entry) => join(dist, entry));

    const findings = findBundleAnnotationProblems(
      files.map((file) => ({
        path: relative(process.cwd(), file),
        text: readFileSync(file, "utf8"),
      })),
    );

    for (const finding of findings) {
      process.stderr.write(
        `copy:check:dist: ${finding.path}: ${finding.match}\n    …${finding.around}…\n`,
      );
    }

    if (findings.length > 0) {
      process.exitCode = 1;
    } else {
      process.stdout.write(
        `copy:check:dist: ${String(files.length)} bundle files, no canvas annotations\n`,
      );
    }
  } else {
    process.stdout.write(
      "copy:check:dist: web/dist is not built; nothing to scan\n",
    );
  }
}
