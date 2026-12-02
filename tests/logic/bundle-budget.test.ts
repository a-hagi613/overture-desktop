import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { inspectBundle } from "../../scripts/check-bundle-size.ts";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

interface FixtureOptions {
  entryBytes?: number;
  missing?: string;
}

function fixture(options: FixtureOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), "overture-bundle-"));
  const assets = join(directory, "assets");

  directories.push(directory);
  mkdirSync(assets);

  const routes = [
    "home",
    "applications",
    "ready",
    "review",
    "matches",
    "profile-account",
    "onboarding",
    "health-page",
  ];

  const entry = "index-test.js";
  const files = [entry];

  for (const route of routes) {
    if (route !== options.missing) {
      files.push(`${route}-test.js`);
    }
  }

  for (const file of files) {
    writeFileSync(
      join(assets, file),
      Buffer.alloc(file === entry ? (options.entryBytes ?? 1024) : 1024),
    );
  }

  writeFileSync(
    join(directory, "index.html"),
    `<script type="module" src="/assets/${entry}"></script><link rel="stylesheet" href="/assets/index-test.css">`,
  );
  writeFileSync(join(assets, "index-test.css"), "body{}");

  return { indexPath: join(directory, "index.html"), assetsDir: assets };
}

describe("§20 bundle budget guard", () => {
  test("a split bundle under every budget passes", () => {
    const { indexPath, assetsDir } = fixture();

    expect(inspectBundle(indexPath, assetsDir).problems).toEqual([]);
  });

  test("an entry bundle that grows past the first-paint budget fails", () => {
    const { indexPath, assetsDir } = fixture({ entryBytes: 1500 * 1024 });

    expect(
      inspectBundle(indexPath, assetsDir).problems.some((problem) =>
        problem.includes("first paint"),
      ),
    ).toBe(true);
  });

  test("a route that stops being split fails", () => {
    const { indexPath, assetsDir } = fixture({ missing: "ready" });

    expect(inspectBundle(indexPath, assetsDir).problems).toContain(
      "the ready route has no split chunk",
    );
  });
});
