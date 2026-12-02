/**
 * Desktop sign-in and device tokens (`docs/SPEC.md` §11.1).
 *
 * The engine opens `/desktop/sign-in` with its PKCE state and challenge. The Worker runs Google OIDC in the
 * system browser, refuses everybody who is not invited, then redirects a five-minute one-time code to the
 * engine's loopback listener. `POST /v1/desktop/token` verifies the engine's verifier and rotates that code row
 * into a rolling 90-day device token; the raw code and token are never stored.
 */

import { Hono } from "hono";
import { z } from "zod";

import {
  DesktopSignInQuerySchema,
  DesktopTokenRequestSchema,
  DesktopTokenResponseSchema,
} from "@overture/shared/server-api";
import {
  COOKIE_TOKEN_TTL_MS,
  DESKTOP_CODE_TTL_MS,
  DEVICE_TOKEN_TTL_MS,
  OAUTH_STATE_TTL_MS,
  googleConfig,
  signingSecret,
} from "../env.ts";
import {
  constantTimeEqual,
  pkceChallenge,
  randomToken,
  signPayload,
  verifyPayload,
} from "../crypto.ts";
import { clearCookie, parseCookies, serialiseCookie } from "../auth/cookies.ts";
import {
  admissionFor,
  admitInvitedUser,
  normaliseEmail,
} from "../auth/accounts.ts";
import { admissionRateLimit } from "../auth/rate-limit-policy.ts";
import { clientIp } from "../client-ip.ts";
import {
  exchangeGoogleCode,
  fetchGoogleProfile,
  googleAuthorizeUrl,
} from "../auth/google.ts";
import {
  insertSession,
  newToken,
  pruneExpiredSessions,
  resolveToken,
  rotateToSessionToken,
  revokeSession,
} from "../auth/session.ts";
import {
  OAUTH_COOKIE,
  SESSION_COOKIE,
  isSecure,
  originFor,
  readAccount,
} from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";
import { errorPage, revokedPage, waitlistPage } from "../pages.ts";
import type { ServerEnv } from "../env.ts";

const oauthStateSchema = z.object({
  state: z.string().min(16).max(128),
  challenge: z.string().min(32).max(128),
  port: z.number().int().min(1024).max(65_535),
  nonce: z.string().min(16).max(128),
  verifier: z.string().min(32).max(256),
  exp: z.number().int().positive(),
});

type OAuthState = z.infer<typeof oauthStateSchema>;

async function signedOauthState(
  context: AccountContext,
  request: Request,
  secret: string | null,
): Promise<OAuthState | null> {
  const signed = parseCookies(request.headers.get("cookie") ?? null).get(
    OAUTH_COOKIE,
  );

  if (secret === null || signed === undefined) {
    return null;
  }

  const parsed = oauthStateSchema.safeParse(
    await verifyPayload(secret, signed),
  );

  return parsed.success && parsed.data.exp > context.now() ? parsed.data : null;
}

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location });

  for (const cookie of cookies) {
    headers.append("set-cookie", cookie);
  }

  return new Response(null, { status: 302, headers });
}

function cookieSeconds(ms: number): number {
  return Math.floor(ms / 1000);
}

/**
 * Registers the sign-in and token routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function desktopAuthRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.get("/desktop/sign-in", async (c) => {
    const limited = admissionRateLimit(
      context,
      `signin:${clientIp(c.req.raw)}`,
    );

    if (limited !== null) {
      return limited;
    }

    const query = DesktopSignInQuerySchema.safeParse(c.req.query());

    if (!query.success) {
      return errorPage(
        "Sign-in link is not valid",
        "Open sign-in from the Overture desktop app so it can create the link.",
        400,
      );
    }

    const google = googleConfig(context.env);
    const secret = signingSecret(context.env);

    if (google === null || secret === null) {
      return errorPage(
        "Sign-in is not configured",
        "This Overture server has no Google sign-in configured yet.",
        503,
      );
    }

    const origin = originFor(c, context);
    const nonce = randomToken(24);
    const verifier = randomToken(32);

    const state: OAuthState = {
      state: query.data.state,
      challenge: query.data.challenge,
      port: query.data.port,
      nonce,
      verifier,
      exp: context.now() + OAUTH_STATE_TTL_MS,
    };

    const signed = await signPayload(secret, state);

    const authorizeUrl = googleAuthorizeUrl(google, {
      clientId: google.clientId,
      redirectUri: `${origin}/api/auth/callback/google`,
      state: nonce,
      codeChallenge: await pkceChallenge(verifier),
    });

    return redirect(authorizeUrl, [
      serialiseCookie(OAUTH_COOKIE, signed, {
        maxAgeSeconds: cookieSeconds(OAUTH_STATE_TTL_MS),
        secure: isSecure(c.req.raw),
      }),
    ]);
  });

  app.get("/api/auth/callback/google", async (c) => {
    const limited = admissionRateLimit(
      context,
      `callback:${clientIp(c.req.raw)}`,
    );

    if (limited !== null) {
      return limited;
    }

    const google = googleConfig(context.env);
    const secret = signingSecret(context.env);

    if (google === null || secret === null) {
      return errorPage(
        "Sign-in is not configured",
        "This Overture server has no Google sign-in configured yet.",
        503,
      );
    }

    const state = await signedOauthState(context, c.req.raw, secret);

    if (state === null) {
      return errorPage(
        "Sign-in expired",
        "Start sign-in again from the Overture desktop app.",
        400,
      );
    }

    const query = c.req.query();

    if (query.error !== undefined) {
      return errorPage(
        "Google sign-in was cancelled",
        "Nothing changed. Start sign-in again when you are ready.",
        400,
      );
    }

    if (query.code === undefined || query.code === "") {
      return errorPage("Google sign-in failed", "Google sent no code.", 400);
    }

    if (query.state !== state.nonce) {
      return errorPage(
        "Sign-in check failed",
        "Start sign-in again from the Overture desktop app.",
        400,
      );
    }

    const origin = originFor(c, context);

    const accessToken = await exchangeGoogleCode(google, {
      code: query.code,
      codeVerifier: state.verifier,
      redirectUri: `${origin}/api/auth/callback/google`,
    });

    if (accessToken === null) {
      return errorPage(
        "Google sign-in failed",
        "Google did not accept this sign-in. Try again.",
        502,
      );
    }

    const profile = await fetchGoogleProfile(google, accessToken);

    if (profile === null) {
      return errorPage(
        "Google account not verified",
        "Use a Google account whose email address Google has verified.",
        403,
      );
    }

    const email = normaliseEmail(profile.email);
    let admission = admissionFor(context.db, email);

    if (admission.kind === "waitlist") {
      return new Response(waitlistPage(), {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "set-cookie": clearCookie(OAUTH_COOKIE, isSecure(c.req.raw)),
        },
      });
    }

    if (admission.kind === "revoked") {
      return new Response(revokedPage(), {
        status: 403,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "set-cookie": clearCookie(OAUTH_COOKIE, isSecure(c.req.raw)),
        },
      });
    }

    if (admission.kind === "invited") {
      const userId = admitInvitedUser(context.db, {
        email,
        name: profile.name,
        nowMs: context.now(),
      });

      admission = { kind: "existing", userId };
    }

    const token = newToken();

    await insertSession(context.db, {
      userId: admission.userId,
      kind: "session",
      token,
      nowMs: context.now(),
      expiresAtMs: context.now() + COOKIE_TOKEN_TTL_MS,
    });

    return redirect(`${origin}/desktop/finish`, [
      serialiseCookie(SESSION_COOKIE, token, {
        maxAgeSeconds: cookieSeconds(COOKIE_TOKEN_TTL_MS),
        secure: isSecure(c.req.raw),
      }),
    ]);
  });

  app.get("/desktop/finish", async (c) => {
    const secret = signingSecret(context.env);
    const account = await readAccount(c, context);

    if (account === null) {
      return errorPage(
        "Sign-in did not complete",
        "Start sign-in again from the Overture desktop app.",
        401,
      );
    }

    const state = await signedOauthState(context, c.req.raw, secret);

    if (state === null) {
      return errorPage(
        "Sign-in expired",
        "Start sign-in again from the Overture desktop app.",
        400,
      );
    }

    const code = newToken();
    const codeRowId = `dc:${state.challenge}:${randomToken(8)}`;

    await insertSession(context.db, {
      userId: account.user.id,
      kind: "desktop-code",
      token: code,
      nowMs: context.now(),
      expiresAtMs: context.now() + DESKTOP_CODE_TTL_MS,
      id: codeRowId,
    });

    const callback = new URL(
      `http://127.0.0.1:${String(state.port)}/auth/callback`,
    );

    callback.searchParams.set("code", code);
    callback.searchParams.set("state", state.state);

    return redirect(callback.toString(), [
      clearCookie(OAUTH_COOKIE, isSecure(c.req.raw)),
    ]);
  });

  app.post("/v1/desktop/token", async (c) => {
    const limited = admissionRateLimit(context, `token:${clientIp(c.req.raw)}`);

    if (limited !== null) {
      return limited;
    }

    pruneExpiredSessions(context.db, context.now());

    let body: unknown;

    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }

    const request = DesktopTokenRequestSchema.safeParse(body);

    if (!request.success) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const session = await resolveToken(
      context.db,
      request.data.code,
      context.now(),
      "desktop-code",
    );

    if (session === null) {
      return c.json({ error: "invalid_grant" }, 400);
    }

    const [prefix, challenge] = session.sessionId.split(":");

    if (prefix !== "dc" || challenge === undefined) {
      return c.json({ error: "invalid_grant" }, 400);
    }

    const computed = await pkceChallenge(request.data.verifier);

    if (!constantTimeEqual(computed, challenge)) {
      return c.json({ error: "invalid_grant" }, 400);
    }

    const token = newToken();

    const expiresAt = await rotateToSessionToken(
      context.db,
      session.sessionId,
      token,
      context.now(),
      DEVICE_TOKEN_TTL_MS,
    );

    return c.json(DesktopTokenResponseSchema.parse({ token, expiresAt }), 200);
  });

  app.get("/api/auth/get-session", async (c) => {
    const account = await readAccount(c, context);

    return c.json({
      user:
        account === null
          ? null
          : {
              id: account.user.id,
              email: account.user.email,
              name: account.user.name,
            },
    });
  });

  app.post("/api/auth/sign-out", async (c) => {
    const account = await readAccount(c, context);

    if (account !== null) {
      revokeSession(context.db, account.sessionId, context.now());
    }

    return c.json({ ok: true }, 200, {
      "set-cookie": clearCookie(SESSION_COOKIE, isSecure(c.req.raw)),
    });
  });

  app.all("/api/auth/*", (c) => c.json({ error: "not_found" }, 404));

  return app;
}
