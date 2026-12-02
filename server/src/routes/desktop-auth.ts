/**
 * Sign-in, device tokens and the browser account page (`docs/SPEC.md` §11.1, §11.2).
 *
 * The engine opens `/desktop/sign-in` with its PKCE state and challenge. The Worker runs Google OIDC in the
 * system browser, refuses everybody who is not invited, then redirects a five-minute one-time code to the
 * engine's loopback listener. `POST /v1/desktop/token` verifies the engine's verifier and rotates that code row
 * into a rolling 90-day device token; the raw code and token are never stored.
 *
 * A person in a normal browser opens `/sign-in` instead, with the same Google callback, invite gate and cookie
 * session. The signed OAuth state names its `flow`, so one callback serves both: the desktop flow finishes on
 * `/desktop/finish`, the web flow lands on `/account`.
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
  stripeConfig,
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
  planRecordFor,
  planRowFor,
} from "../auth/accounts.ts";
import { claimCounts } from "../ai/usage-store.ts";
import { planLimits, planPriceUsd } from "@overture/shared/plans";
import { planFromRow } from "../quota.ts";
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
import type { AccountContext, AppContext } from "../account-context.ts";
import { accountPage, errorPage, revokedPage, waitlistPage } from "../pages.ts";
import type { ServerEnv } from "../env.ts";

const nonceSchema = z.string().min(16).max(128);
const verifierSchema = z.string().min(32).max(256);
const expirySchema = z.number().int().positive();

const desktopFlowSchema = z.object({
  flow: z.literal("desktop"),
  state: z.string().min(16).max(128),
  challenge: z.string().min(32).max(128),
  port: z.number().int().min(1024).max(65_535),
  nonce: nonceSchema,
  verifier: verifierSchema,
  exp: expirySchema,
});

const webFlowSchema = z.object({
  flow: z.literal("web"),
  nonce: nonceSchema,
  verifier: verifierSchema,
  exp: expirySchema,
});

/** The signed OAuth state cookie: one shape per flow, so the callback knows where to send the browser. */
export const oauthStateSchema = z.discriminatedUnion("flow", [
  desktopFlowSchema,
  webFlowSchema,
]);

type OAuthState = z.infer<typeof oauthStateSchema>;

const DESKTOP_SIGN_IN_FIELDS = ["state", "challenge", "port"] as const;

/**
 * The support-facing body for a refused `/desktop/sign-in` link. It names the query fields that failed, never
 * their values, so a person can tell support "challenge" without leaking a state or PKCE challenge.
 * @param error The failed query parse.
 * @returns The explanation for the error page.
 */
export function invalidSignInLinkBody(error: z.ZodError): string {
  const named = new Set<string>();

  for (const issue of error.issues) {
    for (const name of DESKTOP_SIGN_IN_FIELDS) {
      if (issue.path.includes(name)) {
        named.add(name);
      }
    }
  }

  const fields = [...named];

  const opening =
    "Open sign-in from the Overture desktop app so it can create the link.";

  if (fields.length === 0) {
    return opening;
  }

  const list = fields.join(" and ");
  const noun = fields.length === 1 ? "parameter was" : "parameters were";

  return `${opening} The link's ${list} ${noun} missing or invalid.`;
}

function retryMessage(state: OAuthState | null): string {
  return state?.flow === "web"
    ? "Start sign-in again from the Overture website."
    : "Start sign-in again from the Overture desktop app.";
}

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
 * Signs one OAuth state into its cookie and sends the browser to Google.
 * @param c The request context.
 * @param context The shared route context.
 * @param state The flow's nonce, verifier and expiry.
 * @returns The 302 to Google, or a 503 page when Google sign-in is not configured.
 */
async function beginGoogleSignIn(
  c: AppContext,
  context: AccountContext,
  state: OAuthState,
): Promise<Response> {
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
  const signed = await signPayload(secret, state);

  const authorizeUrl = googleAuthorizeUrl(google, {
    clientId: google.clientId,
    redirectUri: `${origin}/api/auth/callback/google`,
    state: state.nonce,
    codeChallenge: await pkceChallenge(state.verifier),
  });

  return redirect(authorizeUrl, [
    serialiseCookie(OAUTH_COOKIE, signed, {
      maxAgeSeconds: cookieSeconds(OAUTH_STATE_TTL_MS),
      secure: isSecure(c.req.raw),
    }),
  ]);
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
        invalidSignInLinkBody(query.error),
        400,
      );
    }

    return await beginGoogleSignIn(c, context, {
      flow: "desktop",
      state: query.data.state,
      challenge: query.data.challenge,
      port: query.data.port,
      nonce: randomToken(24),
      verifier: randomToken(32),
      exp: context.now() + OAUTH_STATE_TTL_MS,
    });
  });

  app.get("/sign-in", async (c) => {
    const limited = admissionRateLimit(
      context,
      `signin:${clientIp(c.req.raw)}`,
    );

    if (limited !== null) {
      return limited;
    }

    if ((await readAccount(c, context)) !== null) {
      return redirect(`${originFor(c, context)}/account`);
    }

    return await beginGoogleSignIn(c, context, {
      flow: "web",
      nonce: randomToken(24),
      verifier: randomToken(32),
      exp: context.now() + OAUTH_STATE_TTL_MS,
    });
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
        "Start sign-in again from the Overture app or website.",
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
      return errorPage("Sign-in check failed", retryMessage(state), 400);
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

    const sessionCookie = serialiseCookie(SESSION_COOKIE, token, {
      maxAgeSeconds: cookieSeconds(COOKIE_TOKEN_TTL_MS),
      secure: isSecure(c.req.raw),
    });

    if (state.flow === "desktop") {
      // `/desktop/finish` still needs the signed state to mint the loopback code.
      return redirect(`${origin}/desktop/finish`, [sessionCookie]);
    }

    return redirect(`${origin}/account`, [
      sessionCookie,
      clearCookie(OAUTH_COOKIE, isSecure(c.req.raw)),
    ]);
  });

  app.get("/account", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return redirect(`${originFor(c, context)}/sign-in`);
    }

    const now = context.now();

    const plan = planFromRow(
      planRowFor(context.db, account.user.id, now) ?? "",
    );

    if (plan === null) {
      return errorPage(
        "Your plan is not available",
        "Ask the person who invited you to check this account's plan.",
        500,
      );
    }

    const counts = claimCounts(context.db, account.user.id, plan, now);
    const record = planRecordFor(context.db, account.user.id, now);
    const config = stripeConfig(context.env);
    const notice = c.req.query("billing");

    return c.html(
      accountPage({
        assignedBy: record?.assignedBy,
        billing: {
          cancelAtPeriodEnd: record?.cancelAtPeriodEnd ?? false,
          currentPeriodEnd:
            record?.periodEndMs === null || record?.periodEndMs === undefined
              ? null
              : new Date(record.periodEndMs).toISOString(),
          enabled: config !== null,
          hasCustomer:
            record?.stripeCustomerId !== null &&
            record?.stripeCustomerId !== undefined,
          notice:
            notice === "success" ||
            notice === "cancelled" ||
            notice === "unavailable"
              ? notice
              : null,
          plans: (["week", "month"] as const).map((kind) => ({
            applications: planLimits(kind).applications ?? 0,
            available: config !== null && config.priceIds[kind] !== null,
            kind,
            periodDays: planLimits(kind).periodDays ?? 0,
            priceUsd: planPriceUsd(kind) ?? 0,
          })),
          status: record?.stripeStatus ?? null,
        },
        email: account.user.email,
        name: account.user.name,
        plan,
        usedPeriod: counts.usedPeriod,
        usedToday: counts.usedToday,
      }),
      200,
    );
  });

  app.post("/account/sign-out", async (c) => {
    const account = await readAccount(c, context);

    if (account !== null) {
      revokeSession(context.db, account.sessionId, context.now());
    }

    return new Response(null, {
      status: 303,
      headers: {
        location: "/",
        "set-cookie": clearCookie(SESSION_COOKIE, isSecure(c.req.raw)),
      },
    });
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

    if (state?.flow !== "desktop") {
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
