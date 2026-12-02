/**
 * The bundle-size guard (`docs/SPEC.md` §20, issue #68).
 *
 * It builds the desktop UI, reads `web/dist`, and refuses a build whose first paint or any route chunk outgrows
 * its budget. The budgets are a ceiling, not a target: they catch a route accidentally pulled back into the entry
 * bundle, or a dependency that doubles a chunk, without failing on ordinary copy edits.
 *
 * `bun run verify` runs this, so every gate build is checked. The build is fast (a few seconds) and is skipped
 * nowhere: a stale `dist` would hide exactly the regression this guard exists for.
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const REPO = join(import.meta.dirname, "..");
const DIST = join(REPO, "web", "dist");
const INDEX = join(DIST, "index.html");

/** Every budget in bytes. Raw sizes are what the disk and the webview read; gzip sizes are what the wire carries. */
export const BUNDLE_BUDGETS = {
  /** The entry plus every module it preloads before the first screen can paint. */
  initialRaw: 1450 * 1024,
  initialGzip: 430 * 1024,
  /** One JavaScript chunk. A route that swallows the app fails here. */
  chunkRaw: 320 * 1024,
  /** Overture's Recharts vendor chunk (`charts-*.js`), approved 2026-12-02. */
  vendorChartsRaw: 500 * 1024,
  /** The one stylesheet. */
  cssRaw: 120 * 1024,
  /** Everything the UI ships, all routes included. */
  // Owner-approved 2026-12-02: a loose ceiling that catches accidents. The first-paint, gzip and chunk budgets are the speed guards.
  totalRaw: 3072 * 1024,
} as const;

/** The route chunks that must exist, so code splitting cannot silently disappear. */
export const REQUIRED_ROUTE_CHUNKS = [
  "home",
  "applications",
  "ready",
  "review",
  "matches",
  "profile-account",
  "onboarding",
  "health-page",
] as const;

export interface BundleFile {
  path: string;
  bytes: number;
  gzip: number;
}

export interface BundleReport {
  initial: BundleFile[];
  chunks: BundleFile[];
  css: BundleFile[];
  problems: string[];
}

function sizeOf(path: string): BundleFile {
  const contents = readFileSync(path);

  return {
    path: relative(REPO, path),
    bytes: contents.byteLength,
    gzip: gzipSync(contents).byteLength,
  };
}

function sum(files: readonly BundleFile[], key: "bytes" | "gzip"): number {
  return files.reduce((total, file) => total + file[key], 0);
}

function kilobytes(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/**
 * Reads the built bundle and checks it against the budgets.
 * @param indexPath The built `index.html`.
 * @param assetsDir The built assets folder.
 * @returns The report, with one problem per violated budget or missing route chunk.
 */
export function inspectBundle(
  indexPath: string,
  assetsDir: string,
): BundleReport {
  const html = readFileSync(indexPath, "utf8");
  const referenced = new Set<string>();

  for (const match of html.matchAll(
    /\/assets\/(?<name>[^"']+\.(?:js|css))/gu,
  )) {
    if (match.groups?.["name"] !== undefined) {
      referenced.add(match.groups["name"]);
    }
  }

  const entries = readdirSync(assetsDir, { encoding: "utf8" });
  const files: BundleFile[] = [];

  for (const entry of entries) {
    if (entry.endsWith(".js") || entry.endsWith(".css")) {
      files.push(sizeOf(join(assetsDir, entry)));
    }
  }

  const initial = files.filter((file) =>
    referenced.has(file.path.split("/").at(-1) ?? ""),
  );

  const chunks = files.filter((file) => file.path.endsWith(".js"));
  const css = files.filter((file) => file.path.endsWith(".css"));
  const problems: string[] = [];

  if (sum(initial, "bytes") > BUNDLE_BUDGETS.initialRaw) {
    problems.push(
      `the first paint loads ${kilobytes(sum(initial, "bytes"))}, over its ${kilobytes(BUNDLE_BUDGETS.initialRaw)} budget`,
    );
  }

  if (sum(initial, "gzip") > BUNDLE_BUDGETS.initialGzip) {
    problems.push(
      `the first paint ships ${kilobytes(sum(initial, "gzip"))} gzipped, over its ${kilobytes(BUNDLE_BUDGETS.initialGzip)} budget`,
    );
  }

  for (const chunk of chunks) {
    const isCharts = /\/charts-[^/]+\.js$/u.test(chunk.path);

    const budget = isCharts
      ? BUNDLE_BUDGETS.vendorChartsRaw
      : BUNDLE_BUDGETS.chunkRaw;

    if (chunk.bytes > budget) {
      problems.push(
        `${chunk.path} is ${kilobytes(chunk.bytes)}, over the ${kilobytes(budget)} ${isCharts ? "charts vendor" : "chunk"} budget`,
      );
    }
  }

  for (const sheet of css) {
    if (sheet.bytes > BUNDLE_BUDGETS.cssRaw) {
      problems.push(
        `${sheet.path} is ${kilobytes(sheet.bytes)}, over the ${kilobytes(BUNDLE_BUDGETS.cssRaw)} stylesheet budget`,
      );
    }
  }

  if (sum(files, "bytes") > BUNDLE_BUDGETS.totalRaw) {
    problems.push(
      `the whole UI is ${kilobytes(sum(files, "bytes"))}, over its ${kilobytes(BUNDLE_BUDGETS.totalRaw)} budget`,
    );
  }

  const names = chunks.map((chunk) => chunk.path).join("\n");

  for (const route of REQUIRED_ROUTE_CHUNKS) {
    if (!new RegExp(`/${route}-[^/]+\\.js$`, "mu").test(names)) {
      problems.push(`the ${route} route has no split chunk`);
    }
  }

  return { initial, chunks, css, problems };
}

if (import.meta.main) {
  const build = spawnSync(
    process.env["OVERTURE_BUN"] ?? "bun",
    ["x", "vite", "build", "--config", "web/vite.config.ts"],
    { cwd: REPO, stdio: "inherit" },
  );

  if (build.status === 0) {
    const report = inspectBundle(INDEX, join(DIST, "assets"));

    process.stdout.write(
      `bundle: first paint ${kilobytes(sum(report.initial, "bytes"))} (${kilobytes(sum(report.initial, "gzip"))} gzip), ${String(report.chunks.length)} JS chunks, ${kilobytes(sum(report.chunks, "bytes"))} JS total\n`,
    );

    for (const chunk of report.chunks.toSorted(
      (left, right) => right.bytes - left.bytes,
    )) {
      process.stdout.write(
        `  ${chunk.path.padEnd(52)} ${kilobytes(chunk.bytes).padStart(10)} ${kilobytes(chunk.gzip).padStart(10)} gzip\n`,
      );
    }

    for (const problem of report.problems) {
      process.stderr.write(`bundle: ${problem}\n`);
    }

    process.exitCode = report.problems.length > 0 ? 1 : 0;
  } else {
    process.exitCode = build.status ?? 1;
  }
}
