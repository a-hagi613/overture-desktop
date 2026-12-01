/**
 * `@overture/engine` — the Bun process that does all the work on the user's computer (§4.1).
 *
 * P2 fills this package in: the database and migrations, encryption and the recovery file, the state machine
 * and scheduler, pacing, every `/api/v1` route, logs and Health. Until then this module only proves the
 * workspace resolves `@overture/shared` with no path tricks.
 */

export const ENGINE_PACKAGE = "P2";

/** The states the engine will own; exported so a later package's smoke test can check the import graph. */
export { APPLICATION_STATES as ENGINE_STATES } from "@overture/shared";
