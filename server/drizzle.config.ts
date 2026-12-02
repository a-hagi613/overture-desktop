import { defineConfig } from "drizzle-kit";

/**
 * Generates the AccountDO's SQLite migrations from the one shared schema (`docs/SPEC.md` §14.2).
 *
 * The migrations are bundled into `src/generated-migrations.ts` by `scripts/bundle-migrations.ts`, because a
 * Worker bundle cannot read files at runtime. `bun run migrations` regenerates both.
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "../shared/src/db/server-schema.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
