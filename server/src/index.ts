/**
 * `@overture/server` — the Cloudflare Worker, AccountDO and RelayDO (§4.2).
 *
 * P5 fills this package in. Until then this module only proves the workspace resolves `@overture/shared`.
 */

export const SERVER_PACKAGE = "P5";

/** Every route P5 must answer, from the one catalogue in `/shared`. */
export { SERVER_ROUTES as ROUTES } from "@overture/shared";
