/**
 * `bun run lint:config` — the lint setup must stay pointed at real files and keep the rules this repo relies on.
 *
 * A jsPlugin path that stopped existing, or a dropped geography rule, fails here before a whole lint run hides
 * it behind an unrelated message.
 */

import { existsSync, readFileSync } from "node:fs";

import { z } from "zod";

const JsPluginSchema = z.object({
  name: z.string().min(1),
  specifier: z.string().min(1),
});

const LintConfigSchema = z.object({
  ignorePatterns: z.array(z.string()),
  jsPlugins: z.array(JsPluginSchema).optional(),
  rules: z.record(z.string(), z.unknown()).optional(),
});

/** Rules this repository depends on, each with the reason it must stay on. */
export const REQUIRED_RULES = [
  "overture/no-disable-directives",
  "overture/no-hardcoded-geography",
  "anti-slop/no-module-mocking",
  "anti-slop/require-safety-comment-for-type-assertion",
] as const;

const configPath = ".oxlintrc.json";

if (import.meta.main) {
  const parsed = LintConfigSchema.safeParse(
    JSON.parse(readFileSync(configPath, "utf8")),
  );

  const problems: string[] = [];

  if (parsed.success) {
    const config = parsed.data;

    for (const plugin of config.jsPlugins ?? []) {
      if (existsSync(plugin.specifier)) {
        continue;
      }

      problems.push(
        `jsPlugin "${plugin.name}" points at a missing file: ${plugin.specifier}`,
      );
    }

    if (!config.ignorePatterns.includes("tools/oxlint/anti-slop/**")) {
      problems.push(
        "the vendored anti-slop rules must stay out of their own lint run",
      );
    }

    for (const rule of REQUIRED_RULES) {
      if (config.rules?.[rule] !== "error") {
        problems.push(`the rule "${rule}" must stay at error`);
      }
    }
  } else {
    problems.push(
      `${configPath} does not match the expected shape: ${parsed.error.message}`,
    );
  }

  for (const problem of problems) {
    process.stderr.write(`lint-config: ${problem}\n`);
  }

  if (problems.length > 0) {
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `lint-config: ${configPath} ok, ${String(REQUIRED_RULES.length)} rules pinned\n`,
    );
  }
}
