/**
 * Desktop sign-in, steps 1–4 of `docs/SPEC.md` §11.1.
 *
 * The engine makes the PKCE pair, opens `{serverOrigin}/desktop/sign-in` in the system browser, serves the
 * loopback callback on its own random port, exchanges the one-time code for a rolling device token and keeps that
 * token sealed with the database key. The UI never sees the token: it calls the engine, and the engine proxies
 * `/v1/me` and uses the token for AI pass-through.
 */

import {
  DesktopTokenResponseSchema,
  MeResponseSchema,
} from "@overture/shared/server-api";
import type { MeResponse } from "@overture/shared/server-api";

import type { Clock } from "../core/clock.ts";
import type { BrowserOpener } from "./browser.ts";
import { createPkcePair } from "./pkce.ts";
import type { RandomBytes } from "./pkce.ts";
import type { TokenStore } from "./token-store.ts";

/** `DESKTOP_SIGN_IN_PATH` from the shared server contract (`§11.1`). */
export const DESKTOP_SIGN_IN_PATH = "/desktop/sign-in";

/** How long one sign-in attempt may take before its state is refused. */
export const SIGN_IN_ATTEMPT_TTL_MS = 10 * 60_000;

/** Why the browser could not be opened. */
export class SignInError extends Error {
  readonly code = "browser_unavailable";

  constructor(message: string) {
    super(message);
    this.name = "SignInError";
  }
}

/** The plain page the browser lands on after the loopback callback. */
export interface CallbackPage {
  status: 200 | 400 | 502;
  html: string;
}

/** What `/v1/me` means to the UI: an account, signed out, or the server unreachable. */
export type MeOutcome =
  | { kind: "ok"; me: MeResponse }
  | { kind: "signed_out" }
  | { kind: "unreachable" };

/** Everything the sign-in flow needs; all of it is injected so the tests never touch a network or a browser. */
export interface SignInServiceDependencies {
  tokenStore: TokenStore;
  /** Forgets the phone pairing when the device token goes, so a signed-out desktop serves no phone (`docs/SPEC.md` §13). */
  clearRelayPairing?: () => void;
  /** The account server, such as `https://overture-next.<account>.workers.dev`. */
  serverOrigin: string;
  /** The engine's own loopback port, known once the HTTP server has bound. */
  callbackPort: () => number;
  clock: Clock;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  openBrowser: BrowserOpener;
  randomBytes?: RandomBytes | undefined;
  attemptTtlMs?: number | undefined;
}

/** The one sign-in attempt in flight. */
interface PendingAttempt {
  state: string;
  verifier: string;
  expiresAtMs: number;
}

/** The engine's sign-in surface, called by the API routes. */
export interface SignInService {
  start: () => Promise<{ url: string }>;
  handleCallback: (params: URLSearchParams) => Promise<CallbackPage>;
  me: () => Promise<MeOutcome>;
  signOut: () => void;
}

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title></head><body style="font-family: system-ui, sans-serif; margin: 4rem auto; max-width: 34rem; padding: 0 1.5rem; color: #191714; background: #fbf8f2"><h1 style="font-size: 1.5rem">${title}</h1><p style="line-height: 1.6">${body}</p></body></html>`;
}

function successPage(): CallbackPage {
  return {
    html: page(
      "You can close this tab",
      "Overture is signing you in. Return to the app to continue.",
    ),
    status: 200,
  };
}

function failurePage(status: 400 | 502, body: string): CallbackPage {
  return { html: page("Sign-in did not finish", body), status };
}

/**
 * Builds the desktop sign-in service.
 * @param dependencies The token store, server origin, callback port, clock, transport and opener.
 * @returns The sign-in surface.
 */
export function createSignInService(
  dependencies: SignInServiceDependencies,
): SignInService {
  const serverOrigin = dependencies.serverOrigin.replace(/\/+$/u, "");
  const ttl = dependencies.attemptTtlMs ?? SIGN_IN_ATTEMPT_TTL_MS;
  let pending: PendingAttempt | null = null;

  async function start(): Promise<{ url: string }> {
    const pair = await createPkcePair(dependencies.randomBytes);
    const port = dependencies.callbackPort();

    if (!Number.isInteger(port) || port < 1) {
      throw new SignInError(
        "the engine has no loopback port to receive the callback",
      );
    }

    pending = {
      expiresAtMs: dependencies.clock.now().getTime() + ttl,
      state: pair.state,
      verifier: pair.verifier,
    };

    const url = new URL(DESKTOP_SIGN_IN_PATH, serverOrigin);

    url.searchParams.set("state", pair.state);
    url.searchParams.set("challenge", pair.challenge);
    url.searchParams.set("port", String(port));

    try {
      await dependencies.openBrowser(url.toString());
    } catch {
      pending = null;
      throw new SignInError("the system browser did not open");
    }

    return { url: url.toString() };
  }

  async function handleCallback(
    params: URLSearchParams,
  ): Promise<CallbackPage> {
    const attempt = pending;

    if (attempt === null) {
      return failurePage(
        400,
        "This sign-in link was already used. Start sign-in again from the app.",
      );
    }

    if (dependencies.clock.now().getTime() > attempt.expiresAtMs) {
      pending = null;

      return failurePage(
        400,
        "This sign-in link expired. Start sign-in again from the app.",
      );
    }

    if (params.get("state") !== attempt.state) {
      // A wrong state never consumes the real attempt: a stray page cannot cancel the user's sign-in.
      return failurePage(
        400,
        "This sign-in link does not belong to this app. Start sign-in again from the app.",
      );
    }

    // The state matched: the one-time attempt is spent even if the server exchange fails below.
    pending = null;

    const code = params.get("code")?.trim() ?? "";

    if (code === "") {
      return failurePage(
        400,
        "The account server did not return a sign-in code. Try again.",
      );
    }

    let response: Response;

    try {
      response = await dependencies.fetch(`${serverOrigin}/v1/desktop/token`, {
        body: JSON.stringify({ code, verifier: attempt.verifier }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    } catch {
      return failurePage(
        502,
        "Overture could not reach the account server. Check the connection, then try again.",
      );
    }

    if (!response.ok) {
      return failurePage(
        400,
        "The account server refused this sign-in. Start sign-in again from the app.",
      );
    }

    const parsed = DesktopTokenResponseSchema.safeParse(
      await response.json().catch(() => null),
    );

    if (!parsed.success) {
      return failurePage(
        502,
        "The account server answered unexpectedly. Try again.",
      );
    }

    dependencies.tokenStore.set(parsed.data.token);

    return successPage();
  }

  return {
    handleCallback,
    me: async (): Promise<MeOutcome> => {
      const token = dependencies.tokenStore.get();

      if (token === null) {
        return { kind: "signed_out" };
      }

      let response: Response;

      try {
        response = await dependencies.fetch(`${serverOrigin}/v1/me`, {
          headers: { authorization: `Bearer ${token}` },
          method: "GET",
        });
      } catch {
        return { kind: "unreachable" };
      }

      if (response.status === 401) {
        // A revoked or expired token is dropped, so the next start asks the person to sign in again.
        dependencies.tokenStore.clear();
        dependencies.clearRelayPairing?.();

        return { kind: "signed_out" };
      }

      if (!response.ok) {
        return { kind: "unreachable" };
      }

      const parsed = MeResponseSchema.safeParse(
        await response.json().catch(() => null),
      );

      return parsed.success
        ? { kind: "ok", me: parsed.data }
        : { kind: "unreachable" };
    },
    signOut: () => {
      pending = null;
      dependencies.tokenStore.clear();
      dependencies.clearRelayPairing?.();
    },
    start,
  };
}
