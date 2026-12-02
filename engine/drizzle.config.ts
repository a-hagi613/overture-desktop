/**
 * Drizzle Kit configuration for the desktop migrations (`docs/SPEC.md` §14.1, §21).
 *
 * The schema itself lives in `@overture/shared` so the engine, the tests and any later package read one
 * definition. `engine/drizzle/` holds the generated SQL that ships as a Tauri resource.
 */

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "../shared/src/db/desktop-schema.ts",
  out: "./drizzle",
});
