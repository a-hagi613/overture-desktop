/**
 * The transport every prep reader uses, injected at the engine boundary.
 *
 * Prep never calls the global `fetch` itself: the caller passes the engine's HTTP function, so tests read the
 * fixtures without module mocking and a later package can add retries, a user agent or a clock in one place.
 */

/** Sends one HTTP request. Identical in shape to `fetch`, minus the `Request` input. */
export type HttpSend = (url: string, init?: RequestInit) => Promise<Response>;
