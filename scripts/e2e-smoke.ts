/**
 * `bun run e2e` — the Playwright harness the Wave 1 and Wave 2 specs plug into (`docs/SPEC.md` §20).
 *
 * Until the first UI lands, this is a smoke check: it proves the pinned Playwright, the config and the spec
 * directory are present and correctly wired, then reports how many specs exist. With `OVERTURE_E2E_FULL=1` and
 * at least one spec, it runs the suite through the pinned Playwright CLI.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const root = join(import.meta.dir, "..");
const configPath = join(root, "tests", "e2e", "playwright.config.ts");
const specDirectory = join(root, "tests", "e2e");

const PinnedPackageSchema = z.object({ version: z.string() });

function installedVersion(relativePath: string): string {
  const text = readFileSync(join(root, relativePath, "package.json"), "utf8");

  return PinnedPackageSchema.parse(JSON.parse(text)).version;
}

function specCount(): number {
  if (!existsSync(specDirectory)) {
    return 0;
  }

  return readdirSync(specDirectory).filter((entry) =>
    entry.endsWith(".spec.ts"),
  ).length;
}

const problems: string[] = [];

if (!existsSync(configPath)) {
  problems.push(`missing Playwright config: ${configPath}`);
}

for (const relativePath of [
  "node_modules/playwright-core",
  "node_modules/@playwright/test",
]) {
  if (!existsSync(join(root, relativePath))) {
    problems.push(`missing ${relativePath}; run bun install`);
    continue;
  }

  const version = installedVersion(relativePath);

  if (version !== "1.64.1") {
    problems.push(
      `${relativePath} is ${version}, but §5 pins 1.64.1 exactly (1.65 breaks Camoufox)`,
    );
  }
}

const specs = specCount();

if (problems.length > 0) {
  for (const problem of problems) {
    process.stderr.write(`e2e: ${problem}\n`);
  }

  process.exitCode = 1;
} else if (process.env.OVERTURE_E2E_FULL === "1" && specs > 0) {
  const child = Bun.spawn({
    cmd: ["bunx", "playwright", "test", "--config", configPath],
    stdout: "inherit",
    stderr: "inherit",
  });

  process.exitCode = await child.exited;
} else {
  process.stdout.write(
    `e2e: harness ready (Playwright 1.64.1, ${String(specs)} spec file(s)); Wave 1 and Wave 2 add the flows\n`,
  );
}
