/**
 * The canonical hash of the answers shown on a review card (`docs/SPEC.md` §6).
 *
 * The card sends this hash with Approve; the engine recomputes it from the answers it stored and refuses a
 * mismatch as stale. The implementation lives in `@overture/shared/api` so the engine and the web card hash
 * exactly the same bytes; this module keeps the engine's import path stable.
 */

export { hashAnswers } from "@overture/shared/api";
