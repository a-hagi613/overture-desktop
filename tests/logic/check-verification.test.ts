import { describe, expect, test } from "bun:test";

import {
  BASE_SKILLS,
  findVerificationProblems,
  PACKAGE_SKILLS,
  packageOf,
  packageSkills,
  parseVerificationBlock,
  REQUIRED_LINES,
} from "../../scripts/check-verification";
import {
  findHardcodedGeography,
  isGeographyAllowedPath,
} from "../../scripts/geography-guard";

const validBody = `Closes #1

## What changed

The foundation.

## Verification

- package: P0 — workspaces, contracts, CI
- verify: \`bun run verify\` 8/8 checks pass
- e2e: none, no UI change
- code-review-and-quality: clean after two rounds; fixed a missed transition guard
- test-driven-development: tests written first for the state machine and quota rules
- ci-cd-and-automation: all workflows green
- security-and-hardening: gitleaks, private-files guard and push protection verified; no findings left
- screenshots: none, no UI change
`;

describe("Verification block: parsing", () => {
  test("reads the block and stops at the next heading", () => {
    const block = parseVerificationBlock(
      `${validBody}\n## Notes\n- verify: ignored\n`,
    );

    expect(block.found).toBe(true);
    expect(block.entries.map((entry) => entry.key)).toContain("package");
    expect(block.entries.map((entry) => entry.key)).not.toContain("notes");
  });

  test("accepts a bold heading and backticked keys", () => {
    const block = parseVerificationBlock("**Verification**\n- `verify`: ok\n");

    expect(block.found).toBe(true);
    expect(block.entries).toEqual([{ key: "verify", value: "ok" }]);
  });

  test("returns not found for prose with no heading", () => {
    expect(parseVerificationBlock("Nothing here.").found).toBe(false);
  });

  test("names the package", () => {
    expect(packageOf(parseVerificationBlock(validBody).entries)).toBe("P0");
    expect(packageOf([])).toBeNull();
    expect(packageOf([{ key: "package", value: "foundation" }])).toBeNull();
  });
});

describe("Verification block: problems", () => {
  test("a complete block passes", () => {
    expect(findVerificationProblems(validBody)).toEqual([]);
  });

  test("rejects a missing block", () => {
    expect(
      findVerificationProblems("Closes #1\n\n## What changed\n\nNothing."),
    ).toEqual(["the pull request body has no Verification block"]);
  });

  test("rejects a block with no entries", () => {
    expect(findVerificationProblems("## Verification\n\n## Notes\n")).toContain(
      "the Verification block has no `- key: verdict` lines",
    );
  });

  test("rejects an empty verdict", () => {
    expect(
      findVerificationProblems(
        validBody.replace("- e2e: none, no UI change", "- e2e:"),
      ),
    ).toContain("the `e2e` line has no verdict");
  });

  test("rejects a placeholder", () => {
    expect(
      findVerificationProblems(
        validBody.replace("none, no UI change", "<spec files>"),
      ),
    ).toContain("the `e2e` line still holds the placeholder <spec files>");
  });

  test("rejects a not-run verdict in any tense", () => {
    for (const verdict of ["not run", "skipped", "was not run", "never run"]) {
      const body = validBody.replace("all workflows green", verdict);

      expect(findVerificationProblems(body)).toContain(
        "the `ci-cd-and-automation` line says not run",
      );
    }
  });

  test("rejects a missing required line", () => {
    expect(
      findVerificationProblems(
        validBody.replace("- verify: `bun run verify` 8/8 checks pass\n", ""),
      ),
    ).toContain("the Verification block is missing the `verify` line");
  });

  test("rejects a missing base skill", () => {
    expect(
      findVerificationProblems(
        validBody.replace(
          "- test-driven-development: tests written first for the state machine and quota rules\n",
          "",
        ),
      ),
    ).toContain(
      "the Verification block is missing the `test-driven-development` skill line",
    );
  });

  test("rejects a missing package skill", () => {
    expect(
      findVerificationProblems(
        validBody.replace(
          "- security-and-hardening: gitleaks, private-files guard and push protection verified; no findings left\n",
          "",
        ),
      ),
    ).toContain(
      "the Verification block is missing the `security-and-hardening` skill line required by package P0",
    );
  });

  test("requires the skills of whichever package the line names", () => {
    const body = validBody.replace("P0 —", "P4 —");

    expect(findVerificationProblems(body)).toContain(
      "the Verification block is missing the `doubt-driven-development` skill line required by package P4",
    );
  });

  test("rejects a package line that names no package", () => {
    expect(
      findVerificationProblems(
        validBody.replace("P0 — workspaces, contracts, CI", "foundation work"),
      ),
    ).toContain(
      "the `package` line does not name a work package (for example P0)",
    );
  });

  test("lists every problem in one pass", () => {
    const problems = findVerificationProblems(
      "## Verification\n- e2e: not run\n",
    );

    expect(problems.length).toBeGreaterThan(4);
    expect(problems).toContain(
      "the Verification block is missing the `package` line",
    );
  });

  test("the tables match AGENTS.md and SPEC §22", () => {
    expect(BASE_SKILLS).toEqual([
      "code-review-and-quality",
      "test-driven-development",
    ]);
    expect(REQUIRED_LINES).toEqual(["package", "verify", "e2e"]);
    expect(PACKAGE_SKILLS.P0).toEqual([
      "ci-cd-and-automation",
      "security-and-hardening",
    ]);
    expect(PACKAGE_SKILLS.P1).toContain("tauri-v2");
    expect(packageSkills("P0")).toEqual(PACKAGE_SKILLS.P0);
    expect(packageSkills("P99")).toEqual([]);
  });
});

const colonSkillVerdict =
  "clean after two rounds; kept 1 finding: out of scope";

function uiPackageBody(packageLine: string): string {
  return `Closes #20

## What changed

The onboarding screens.

## Verification

- package: ${packageLine}
- verify: \`bun run verify\` 8/8 checks pass
- e2e: tests/e2e/onboarding.spec.ts: 3 passed
- code-review-and-quality: clean after two rounds
- test-driven-development: failing tests written first
- frontend-ui-engineering: clean
- design:design-critique: clean after two rounds
- vercel-react-best-practices: clean
- screenshots: 390px and 1280px, light and dark
`;
}

describe("Verification block: colon-namespaced skill keys", () => {
  test("a complete P6 block passes and keeps the namespaced key whole", () => {
    const body = uiPackageBody("P6 — onboarding and review screens");
    const block = parseVerificationBlock(body);

    expect(block.entries.map((entry) => entry.key)).toContain(
      "design:design-critique",
    );
    expect(block.entries.map((entry) => entry.key)).not.toContain("design");
    expect(findVerificationProblems(body)).toEqual([]);
  });

  test("a complete P7 block passes", () => {
    const body = uiPackageBody("P7 — needs you and settings");

    expect(findVerificationProblems(body)).toEqual([]);
  });

  test("parses plain, backticked and bold namespaced keys", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["- design:design-critique: clean", "clean"],
      ["- `design:design-critique`: clean", "clean"],
      ["- **design:design-critique**: clean", "clean"],
      [`- design:design-critique: ${colonSkillVerdict}`, colonSkillVerdict],
      [`- \`design:design-critique\`: ${colonSkillVerdict}`, colonSkillVerdict],
      [`- **design:design-critique**: ${colonSkillVerdict}`, colonSkillVerdict],
    ];

    for (const [line, value] of cases) {
      const block = parseVerificationBlock(`**Verification**\n${line}\n`);

      expect(block.entries).toEqual([{ key: "design:design-critique", value }]);
    }
  });

  test("keeps a plain key when its verdict holds colons", () => {
    const block = parseVerificationBlock(
      "## Verification\n- verify: bun run verify: 7/7 pass\n- e2e: tests/e2e/a.spec.ts: 2 passed\n",
    );

    expect(block.entries).toEqual([
      { key: "verify", value: "bun run verify: 7/7 pass" },
      { key: "e2e", value: "tests/e2e/a.spec.ts: 2 passed" },
    ]);
  });

  test("rejects an empty verdict on a plain key", () => {
    expect(
      findVerificationProblems(
        uiPackageBody("P6 — onboarding screens").replace(
          "- e2e: tests/e2e/onboarding.spec.ts: 3 passed",
          "- e2e:",
        ),
      ),
    ).toEqual(["the `e2e` line has no verdict"]);
  });

  test("rejects an empty verdict on a namespaced key", () => {
    expect(
      findVerificationProblems(
        uiPackageBody("P6 — onboarding screens").replace(
          "- design:design-critique: clean after two rounds",
          "- design:design-critique:",
        ),
      ),
    ).toEqual(["the `design:design-critique` line has no verdict"]);
  });
});

describe("SPEC §7.0 geography guard", () => {
  test("finds a hard-coded country or city", () => {
    expect(findHardcodedGeography('const city = "Berlin";')?.term).toBe(
      "Berlin",
    );
    expect(findHardcodedGeography('places: ["united states"]')?.term).toBe(
      "united states",
    );
    expect(findHardcodedGeography('q = "New York"')?.term).toBe("New York");
  });

  test("ignores ordinary words and place ids", () => {
    expect(findHardcodedGeography('const id = "place_12345";')).toBeNull();
    expect(
      findHardcodedGeography("const role = 'backend engineer';"),
    ).toBeNull();
    expect(findHardcodedGeography('code: "DE"')).toBeNull();
  });

  test("allows fixtures, tests and docs, and forbids source", () => {
    expect(isGeographyAllowedPath("fixtures/greenhouse/berlin.json")).toBe(
      true,
    );
    expect(isGeographyAllowedPath("tests/logic/places.test.ts")).toBe(true);
    expect(isGeographyAllowedPath("docs/research/note.md")).toBe(true);
    expect(isGeographyAllowedPath("shared/src/places.ts")).toBe(false);
    expect(
      isGeographyAllowedPath("/abs/repo/engine/src/sources/search.ts"),
    ).toBe(false);
  });
});
