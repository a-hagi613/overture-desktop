/**
 * The Worker's bindings, variables and secrets, and the small readers that turn them into typed configuration.
 *
 * `PUBLIC_ORIGIN` is a variable, never a literal in code: the same bundle serves `wrangler dev`, the
 * `overture-next` workers.dev address and (later, by owner decision) the custom domain (`docs/SPEC.md` §4.2).
 * Secrets arrive only through wrangler secrets / `.dev.vars` and are never logged.
 */

import type { DurableObjectNamespace } from "./types.ts";

export const DEFAULT_GOOGLE_AUTHORIZE_URL =
  "https://accounts.google.com/o/oauth2/v2/auth";

export const DEFAULT_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const DEFAULT_GOOGLE_USERINFO_URL =
  "https://openidconnect.googleapis.com/v1/userinfo";

export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";

export const DEFAULT_STRIPE_API_BASE_URL = "https://api.stripe.com";

/** The scopes the desktop sign-in asks Google for, and nothing else (§11.1, §16). */
export const GOOGLE_SCOPES = "openid email profile";

/** A device token rolls forward for 90 days from its last use (§11.1). */
export const DEVICE_TOKEN_DAYS = 90;
export const DEVICE_TOKEN_TTL_MS = DEVICE_TOKEN_DAYS * 24 * 60 * 60 * 1000;

/** The browser cookie session the phone uses is shorter than the device token. */
export const COOKIE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The one-time code the browser hands to the engine lives for five minutes. */
export const DESKTOP_CODE_TTL_MS = 5 * 60 * 1000;

/** The signed OAuth state cookie lives for ten minutes, covering a slow Google consent screen. */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

/** The default monthly AI allowance per account, in micros of a US dollar (§11.3). */
export const DEFAULT_MONTHLY_AI_BUDGET_MICROS = 5_000_000;

export interface ServerEnv {
  ACCOUNT: DurableObjectNamespace;
  RELAY: DurableObjectNamespace;
  /** The built phone app (`server/phone-dist`), served only under `/app`. */
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  PUBLIC_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_AUTHORIZE_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  GOOGLE_USERINFO_URL?: string;
  BETTER_AUTH_SECRET?: string;
  ADMIN_TOKEN?: string;
  /** VAPID public key (uncompressed P-256, base64url). A secret of the Worker (`§4.2`). */
  VAPID_PUBLIC_KEY?: string;
  /** VAPID private scalar (base64url). A secret of the Worker (`§4.2`). */
  VAPID_PRIVATE_KEY?: string;
  /** VAPID contact subject, `mailto:` or `https:`. */
  VAPID_SUBJECT?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_BASE_URL?: string;
  AI_MONTHLY_BUDGET_MICROS?: string;
  /** Stripe test-mode secrets (`§11.2`); absent means billing is off and Checkout is never offered. */
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** Where the Stripe API lives; stripe-mock in CI, the real API otherwise. */
  STRIPE_API_BASE_URL?: string;
  /** The Stripe price ids each paid plan sells, configured as Worker variables. */
  STRIPE_PRICE_WEEK?: string;
  STRIPE_PRICE_MONTH?: string;
}

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  apiBaseUrl: string;
  priceIds: {
    week: string | null;
    month: string | null;
  };
}

/** The environment keys Stripe reads, so a test can pass a plain object. */
export type StripeEnv = Pick<
  ServerEnv,
  | "STRIPE_SECRET_KEY"
  | "STRIPE_WEBHOOK_SECRET"
  | "STRIPE_API_BASE_URL"
  | "STRIPE_PRICE_WEEK"
  | "STRIPE_PRICE_MONTH"
>;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
}

export interface AnthropicConfig {
  apiKey: string;
  baseUrl: string;
}

function text(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";

  return trimmed === "" ? null : trimmed;
}

/**
 * Strips a trailing slash so two origins compare and concatenate predictably.
 * @param origin The configured origin.
 * @returns The origin without a trailing slash.
 */
export function normaliseOrigin(origin: string): string {
  return origin.replace(/\/+$/u, "");
}

/**
 * The public origin every callback and cookie is built from.
 * @param request The request being served.
 * @param env The bindings.
 * @returns The configured origin, else the request's own origin for local development.
 */
export function publicOrigin(request: Request, env: ServerEnv): string {
  const configured = text(env.PUBLIC_ORIGIN);

  return normaliseOrigin(configured ?? new URL(request.url).origin);
}

/**
 * The Google OAuth configuration, or null when the deployment has not set it.
 * @param env The bindings.
 * @returns The client id, secret and endpoints.
 */
export function googleConfig(env: ServerEnv): GoogleConfig | null {
  const clientId = text(env.GOOGLE_CLIENT_ID);
  const clientSecret = text(env.GOOGLE_CLIENT_SECRET);

  if (clientId === null || clientSecret === null) {
    return null;
  }

  return {
    clientId,
    clientSecret,
    authorizeUrl:
      text(env.GOOGLE_AUTHORIZE_URL) ?? DEFAULT_GOOGLE_AUTHORIZE_URL,
    tokenUrl: text(env.GOOGLE_TOKEN_URL) ?? DEFAULT_GOOGLE_TOKEN_URL,
    userinfoUrl: text(env.GOOGLE_USERINFO_URL) ?? DEFAULT_GOOGLE_USERINFO_URL,
  };
}

/**
 * The Anthropic pass-through configuration, or null when no key is configured.
 * @param env The bindings.
 * @returns The key and base URL.
 */
export function anthropicConfig(env: ServerEnv): AnthropicConfig | null {
  const apiKey = text(env.ANTHROPIC_API_KEY);

  if (apiKey === null) {
    return null;
  }

  return {
    apiKey,
    baseUrl: normaliseOrigin(
      text(env.ANTHROPIC_BASE_URL) ?? DEFAULT_ANTHROPIC_BASE_URL,
    ),
  };
}

/**
 * The signing secret for cookies and the OAuth state.
 * @param env The bindings.
 * @returns The secret, or null when the deployment has not set one.
 */
export function signingSecret(env: ServerEnv): string | null {
  const secret = text(env.BETTER_AUTH_SECRET);

  return secret !== null && secret.length >= 32 ? secret : null;
}

/**
 * The monthly AI allowance in micros.
 * @param env The bindings.
 * @returns The configured allowance, else the default.
 */
export function monthlyAiBudgetMicros(env: ServerEnv): number {
  const configured = Number(text(env.AI_MONTHLY_BUDGET_MICROS) ?? "");

  if (!Number.isFinite(configured) || configured < 0) {
    return DEFAULT_MONTHLY_AI_BUDGET_MICROS;
  }

  return Math.floor(configured);
}

/**
 * The Stripe test-mode configuration, or null when billing is not set up on this deployment.
 *
 * Both secrets and both price ids are required: without a webhook secret no signed event can be trusted,
 * without a secret key no Checkout session can be created, and without a price id a paid plan cannot be
 * sold. `§11.2` disables every billing route in that case so the account page offers the trial.
 * @param env The bindings.
 * @returns The Stripe configuration, or null when billing is off.
 */
export function stripeConfig(env: StripeEnv): StripeConfig | null {
  const secretKey = text(env.STRIPE_SECRET_KEY);
  const webhookSecret = text(env.STRIPE_WEBHOOK_SECRET);
  const priceWeek = text(env.STRIPE_PRICE_WEEK);
  const priceMonth = text(env.STRIPE_PRICE_MONTH);

  if (
    secretKey === null ||
    webhookSecret === null ||
    priceWeek === null ||
    priceMonth === null
  ) {
    return null;
  }

  // Test mode only (`§11.2`): a live key means somebody deployed the wrong secret, so billing stays off.
  if (secretKey.startsWith("sk_live_")) {
    return null;
  }

  return {
    apiBaseUrl: normaliseOrigin(
      text(env.STRIPE_API_BASE_URL) ?? DEFAULT_STRIPE_API_BASE_URL,
    ),
    priceIds: {
      month: priceMonth,
      week: priceWeek,
    },
    secretKey,
    webhookSecret,
  };
}
