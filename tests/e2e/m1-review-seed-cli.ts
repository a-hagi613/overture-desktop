/**
 * The Bun side of the M1 review spec (`docs/SPEC.md` §20).
 *
 * Playwright runs on Node, so it cannot open the engine's `bun:sqlite` database itself. This script seeds a fresh
 * database through the real prep seam, or prepares one pending card, and prints a JSON receipt on stdout.
 */

import { rmSync } from "node:fs";

import {
  decodeMasterKey,
  encodeMasterKey,
} from "../../engine/src/db/crypto.ts";
import { preparePendingCard, seedReviewCards } from "./m1-review-seed.ts";

/**
 * Reads one `--name value` pair.
 * @param name The flag name without dashes.
 * @returns The value that follows it.
 */
function argument(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const [value] = index === -1 ? [] : process.argv.slice(index + 1, index + 2);

  if (value === undefined) {
    throw new Error(`missing --${name}`);
  }

  return value;
}

const action = process.argv.at(2);

if (action === "seed") {
  const seeded = await seedReviewCards();

  process.stdout.write(
    `${JSON.stringify({
      cards: seeded.cards,
      dbPath: seeded.dbPath,
      directory: seeded.directory,
      fillingId: seeded.fillingId,
      key: encodeMasterKey(seeded.key),
      needsYouId: seeded.needsYouId,
    })}\n`,
  );
} else if (action === "prepare") {
  await preparePendingCard({
    dbPath: argument("db"),
    key: decodeMasterKey(argument("key")),
    slug: argument("slug"),
  });

  process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
} else if (action === "cleanup") {
  rmSync(argument("dir"), { force: true, recursive: true });
  process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
} else {
  throw new Error(`unknown action ${String(action)}`);
}
