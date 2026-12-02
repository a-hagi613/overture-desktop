/**
 * Overture parity guard (issue #182).
 *
 * The desktop UI is Overture's web UI copied byte for byte (`AGENTS.md` → "UI work"). This guard checks that:
 *
 * 1. every copied file under `web/src` and every copied `web/shared` file still hashes to its Overture 0f52307d value
 *    in `scripts/overture-parity.json` (adapters, bootstrap files and the omitted `sw.ts` are listed and not compared);
 * 2. no file appears under `web/src/components` or `web/src/routes` that is neither an Overture file nor on the
 *    desktop-only allow-list, so a new component cannot be rolled outside the copy.
 *
 * OWNER-ONLY MANIFEST: `scripts/overture-parity.json` and this allow-list logic change only with the owner's
 * approval. Never add a path to an allow-list to make the guard pass; fix the copied file or ask the owner.
 * Run: `bun run scripts/overture-parity-guard.ts`. It needs no Overture checkout: the hashes are in the manifest.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { z } from "zod";

const ManifestSchema = z.object({
  _owner: z.string(),
  overture: z.literal("0f52307d"),
  allow: z.object({
    adapters: z.array(z.string()),
    adapterTests: z.array(z.string()),
    bootstrap: z.array(z.string()),
    desktopOnly: z.array(z.string()),
    omitted: z.array(z.string()),
  }),
  files: z.record(z.string(), z.string()),
  shared: z.record(z.string(), z.string()),
});

const manifest = ManifestSchema.parse(
  JSON.parse(readFileSync("scripts/overture-parity.json", "utf8")),
);

const failures: string[] = [];

const sha256 = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

const exempt = new Set([
  ...manifest.allow.adapters,
  ...manifest.allow.bootstrap,
  ...manifest.allow.omitted,
]);

for (const [path, expected] of Object.entries(manifest.files)) {
  if (exempt.has(path)) {
    continue;
  }

  if (!existsSync(path)) {
    failures.push(`${path}: copied Overture file is missing`);
    continue;
  }

  if (sha256(path) !== expected) {
    failures.push(
      `${path}: differs from Overture 0f52307d (the copy must stay byte-identical)`,
    );
  }
}

for (const path of manifest.allow.omitted) {
  if (existsSync(path)) {
    failures.push(
      `${path}: listed as omitted but present; remove it or ask the owner`,
    );
  }
}

for (const [path, expected] of Object.entries(manifest.shared)) {
  if (!existsSync(path)) {
    failures.push(`${path}: copied Overture shared file is missing`);
  } else if (sha256(path) !== expected) {
    failures.push(
      `${path}: differs from Overture 0f52307d src/shared (must stay byte-identical)`,
    );
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir)
    .flatMap((entry) => {
      const path = join(dir, entry);

      return statSync(path).isDirectory() ? walk(path) : [path];
    })
    .map((path) => path.split("\\").join("/"));
}

const allowedNew = new Set([
  ...manifest.allow.desktopOnly,
  ...manifest.allow.adapterTests,
]);

for (const root of ["web/src/components", "web/src/routes"]) {
  if (!existsSync(root)) {
    continue;
  }

  for (const path of walk(root)) {
    const rel = relative(".", path).split("\\").join("/");

    if (!(rel in manifest.files) && !allowedNew.has(rel)) {
      failures.push(
        `${rel}: new component or route file outside the Overture copy and the allow-list`,
      );
    }
  }
}

if (existsSync("web/shared")) {
  for (const path of walk("web/shared")) {
    const rel = relative(".", path).split("\\").join("/");

    if (!(rel in manifest.shared)) {
      failures.push(
        `${rel}: file under web/shared that is not in the Overture copy`,
      );
    }
  }
}

if (failures.length > 0) {
  process.stderr.write(`overture-parity: ${failures.length} problem(s)\n`);

  for (const failure of failures) {
    process.stderr.write(`  - ${failure}\n`);
  }

  process.exit(1);
}

process.stdout.write(
  `overture-parity: ${Object.keys(manifest.files).length} Overture files and ${Object.keys(manifest.shared).length} shared files checked, no drift\n`,
);
