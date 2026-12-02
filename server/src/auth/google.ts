/**
 * The Google half of sign-in: the authorization URL, the code exchange and the verified profile (`§11.1`).
 *
 * Only `openid email profile` is requested, and an address is accepted only when Google marks it verified. No
 * token, code or profile body is ever logged or stored; the raw OAuth tokens stay inside this module.
 *
 * Why not better-auth: `§5` names it, but its Drizzle adapter needs `account` and `verification` tables and user
 * columns (`emailVerified`, `image`, `updatedAt`) that the frozen `§14.2` schema does not have, and `§14.2` says
 * nothing beyond its eight tables may be stored. This module implements the same Google OIDC + cookie/bearer
 * contract the plugins would provide, directly over those eight tables; the routes stay under `/api/auth/*`.
 */

import { z } from "zod";

import { GOOGLE_SCOPES } from "../env.ts";
import type { GoogleConfig } from "../env.ts";

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().optional(),
  id_token: z.string().optional(),
});

const userInfoSchema = z.object({
  sub: z.string().min(1),
  email: z.string().min(3),
  email_verified: z.union([z.boolean(), z.literal("true")]),
  name: z.string().optional(),
});

export interface GoogleProfile {
  subject: string;
  email: string;
  name: string | null;
}

export interface GoogleCallbackParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

/**
 * Builds the Google consent URL for one sign-in.
 * @param config The client id and the authorize endpoint.
 * @param params The callback, the state nonce and the PKCE challenge.
 * @returns The absolute URL the browser is sent to.
 */
export function googleAuthorizeUrl(
  config: Pick<GoogleConfig, "clientId" | "authorizeUrl">,
  params: GoogleCallbackParams,
): string {
  const url = new URL(config.authorizeUrl);

  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPES);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  url.searchParams.set("access_type", "online");

  return url.toString();
}

/**
 * Exchanges one authorization code for an access token.
 * @param config The client credentials and the token endpoint.
 * @param input The code, the verifier and the exact redirect URI.
 * @returns The access token, or null when Google refused.
 */
export async function exchangeGoogleCode(
  config: GoogleConfig,
  input: { code: string; codeVerifier: string; redirectUri: string },
): Promise<string | null> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
  });

  let response: Response;

  try {
    response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  const parsed = tokenResponseSchema.safeParse(
    await response.json().catch(() => null),
  );

  return parsed.success ? parsed.data.access_token : null;
}

/**
 * Reads the verified profile behind an access token.
 * @param config The userinfo endpoint.
 * @param accessToken The token Google issued.
 * @returns The profile, or null when it is not a verified Google account.
 */
export async function fetchGoogleProfile(
  config: Pick<GoogleConfig, "userinfoUrl">,
  accessToken: string,
): Promise<GoogleProfile | null> {
  let response: Response;

  try {
    response = await fetch(config.userinfoUrl, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  const parsed = userInfoSchema.safeParse(
    await response.json().catch(() => null),
  );

  if (!parsed.success) {
    return null;
  }

  const verified =
    parsed.data.email_verified === true ||
    parsed.data.email_verified === "true";

  if (!verified) {
    return null;
  }

  return {
    subject: parsed.data.sub,
    email: parsed.data.email,
    name: parsed.data.name ?? null,
  };
}
