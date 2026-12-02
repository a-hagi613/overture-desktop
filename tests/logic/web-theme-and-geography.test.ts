import { describe, expect, test } from "bun:test";

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { resolveThemeMode } from "../../web/src/lib/theme-mode.ts";
import { findHardcodedGeography } from "../../scripts/geography-guard.ts";

const ROOT = join(import.meta.dir, "..", "..");

describe("theme mode (DESIGN.md §2: light and dark, saved choice wins)", () => {
  test("a saved choice wins over the system setting", () => {
    expect(resolveThemeMode("light", true)).toBe("light");
    expect(resolveThemeMode("dark", false)).toBe("dark");
  });

  test("with no saved choice, the system setting decides", () => {
    expect(resolveThemeMode(null, true)).toBe("dark");
    expect(resolveThemeMode(null, false)).toBe("light");
  });

  test("an unknown saved value is ignored", () => {
    expect(resolveThemeMode("sepia", true)).toBe("dark");
  });
});

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);

    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }

    return /\.(?:ts|tsx)$/u.test(entry) ? [path] : [];
  });
}

describe("geography guard (SPEC §7.0): no hard-coded countries or cities in web/src", () => {
  test("web source names no place; search geography comes from FreeHire place ids", () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(join(ROOT, "web", "src"))) {
      const lines = readFileSync(file, "utf8").split("\n");

      for (const [index, line] of lines.entries()) {
        const found = findHardcodedGeography(line);

        if (found !== null) {
          offenders.push(
            `${relative(ROOT, file)}:${index + 1} "${found.term}"`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
