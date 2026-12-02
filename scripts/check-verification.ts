/**
 * The Verification-block guard (`AGENTS.md`, `docs/SPEC.md` §22).
 *
 * Every pull request body ends with a `Verification` block that names its work package, the verify command's
 * result, the e2e outcome, and one real verdict per mandatory skill. This script rejects a missing block, a
 * missing or empty line, a placeholder, a "not run" verdict, and a package whose skills are not listed.
 */

import { readFileSync } from "node:fs";

const headingPattern = /^(?:#{1,6}\s+verification|\*\*verification\*\*)\s*$/iu;
const anyHeadingPattern = /^(?:#{1,6}\s|\*\*[^*]+\*\*\s*$)/iu;

// A key may be namespaced (`design:design-critique`), so it can hold one colon; the verdict holds the rest, colons
// and all. Keys are matched before the fallback so a plain key keeps its whole verdict (`verify: bun run verify: ok`).
const entryPattern =
  /^\s*[-*]\s+(?<key>(?:[*`]*[a-z0-9_-]+(?::[a-z0-9_-]+)?[*`]*)|[^:]+?)\s*:\s*(?<value>.*)$/iu;

const placeholderPattern = /^(?:<[^>]*>|todo|tbd)$/iu;

const notRunPattern =
  /^(?:(?:it|this|the\s+\S+)\s+)?(?:(?:was|is|were|has|had|have)\s+)?(?:not[\s-]*run|never\s+run|skipped)\b/iu;

/** Skills every package runs (`AGENTS.md`). */
export const BASE_SKILLS = [
  "code-review-and-quality",
  "test-driven-development",
] as const;

/** The package skills of `docs/SPEC.md` §22, keyed by package id. */
export const PACKAGE_SKILLS = {
  P0: ["ci-cd-and-automation", "security-and-hardening"],
  P1: ["tauri-v2", "security-and-hardening"],
  P2: ["api-and-interface-design", "security-and-hardening"],
  P3: ["api-and-interface-design", "source-driven-development"],
  P4: ["doubt-driven-development"],
  P5: ["security-and-hardening", "api-and-interface-design"],
  P6: [
    "frontend-ui-engineering",
    "design:design-critique",
    "vercel-react-best-practices",
  ],
  P7: [
    "frontend-ui-engineering",
    "design:design-critique",
    "vercel-react-best-practices",
  ],
  P8: ["debugging-and-error-recovery"],
  P9: [
    "debugging-and-error-recovery",
    "doubt-driven-development",
    "observability-and-instrumentation",
  ],
  P10: ["debugging-and-error-recovery"],
  P11: ["debugging-and-error-recovery"],
  P12: ["debugging-and-error-recovery"],
  P13: ["debugging-and-error-recovery", "security-and-hardening"],
  P14: ["security-and-hardening", "frontend-ui-engineering"],
} as const satisfies Record<string, readonly string[]>;

const SKILLS_BY_PACKAGE = new Map<string, readonly string[]>(
  Object.entries(PACKAGE_SKILLS),
);

/**
 * The skills one package must list in its Verification block.
 * @param packageId A package id such as `P0`.
 * @returns Its skills, or an empty list for a package this table does not know.
 */
export function packageSkills(packageId: string): readonly string[] {
  return SKILLS_BY_PACKAGE.get(packageId) ?? [];
}

/** Lines every block must carry (`AGENTS.md`). */
export const REQUIRED_LINES = ["package", "verify", "e2e"] as const;

/** One `- key: verdict` line of a Verification block. */
export interface VerificationEntry {
  key: string;
  value: string;
}

/** A parsed Verification block: whether the body has one, and the entries it lists. */
export interface VerificationBlock {
  found: boolean;
  entries: VerificationEntry[];
}

function flagValue(name: string): string | null {
  const position = process.argv.indexOf(name);

  if (position === -1) {
    return null;
  }

  return process.argv[position + 1] ?? null;
}

function normalizeKey(key: string): string {
  return key.replaceAll("*", "").replaceAll("`", "").trim().toLowerCase();
}

/**
 * Reads the `Verification` block out of a pull request body. The block starts at a `Verification` heading
 * (plain or bold) and ends at the next heading, so prose before or after it is ignored.
 * @param body The pull request body, with either line ending.
 * @returns Whether the block exists and its `- key: verdict` entries.
 */
export function parseVerificationBlock(body: string): VerificationBlock {
  const lines = body
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");

  const start = lines.findIndex((line) => headingPattern.test(line.trim()));

  if (start === -1) {
    return { found: false, entries: [] };
  }

  const entries: VerificationEntry[] = [];

  for (const line of lines.slice(start + 1)) {
    if (anyHeadingPattern.test(line.trim())) {
      break;
    }

    const match = entryPattern.exec(line);

    if (match?.groups) {
      entries.push({
        key: normalizeKey(match.groups.key ?? ""),
        value: (match.groups.value ?? "").trim(),
      });
    }
  }

  return { found: true, entries };
}

/**
 * The package a block names, e.g. `P0` for a `package: P0 — …` line.
 * @param entries The parsed entries.
 * @returns The package id, or null when the line is missing or names none.
 */
export function packageOf(
  entries: readonly VerificationEntry[],
): string | null {
  const entry = entries.find((candidate) => candidate.key === "package");

  if (entry === undefined) {
    return null;
  }

  const match = /\b(?<package>P\d{1,2})\b/u.exec(entry.value);

  return match?.groups?.package ?? null;
}

/**
 * Lists everything wrong with a pull request's Verification block, so a worker sees every fix in one pass.
 * @param body The pull request body.
 * @returns One message per problem; an empty list means the block is complete and clean.
 */
export function findVerificationProblems(body: string): string[] {
  const block = parseVerificationBlock(body);

  if (!block.found) {
    return ["the pull request body has no Verification block"];
  }

  const problems: string[] = [];

  if (block.entries.length === 0) {
    problems.push("the Verification block has no `- key: verdict` lines");
  }

  for (const entry of block.entries) {
    if (entry.value.length === 0) {
      problems.push(`the \`${entry.key}\` line has no verdict`);
      continue;
    }

    if (placeholderPattern.test(entry.value)) {
      problems.push(
        `the \`${entry.key}\` line still holds the placeholder ${entry.value}`,
      );
    }

    if (notRunPattern.test(entry.value)) {
      problems.push(`the \`${entry.key}\` line says not run`);
    }
  }

  const keys = new Set(block.entries.map((entry) => entry.key));

  for (const line of REQUIRED_LINES) {
    if (!keys.has(line)) {
      problems.push(`the Verification block is missing the \`${line}\` line`);
    }
  }

  for (const skill of BASE_SKILLS) {
    if (!keys.has(skill)) {
      problems.push(
        `the Verification block is missing the \`${skill}\` skill line`,
      );
    }
  }

  const packageId = packageOf(block.entries);

  if (packageId === null) {
    problems.push(
      "the `package` line does not name a work package (for example P0)",
    );
  } else {
    for (const skill of packageSkills(packageId)) {
      if (!keys.has(skill)) {
        problems.push(
          `the Verification block is missing the \`${skill}\` skill line required by package ${packageId}`,
        );
      }
    }
  }

  return problems;
}

if (import.meta.main) {
  const bodyFile = flagValue("--body-file");
  const body = bodyFile === null ? "" : readFileSync(bodyFile, "utf8");
  const problems = findVerificationProblems(body);

  if (problems.length > 0) {
    for (const problem of problems) {
      process.stderr.write(`verification: ${problem}\n`);
    }

    process.exitCode = 1;
  } else {
    process.stdout.write("verification: ok\n");
  }
}
