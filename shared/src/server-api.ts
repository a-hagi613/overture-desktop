/**
 * The server's HTTP contracts (`docs/SPEC.md` §11, §13, §15).
 *
 * The Worker is the only party that knows about accounts and plans; these schemas are what the engine, the
 * phone and the website share with it. No schema here carries job or answer content, by design (§2 rule 6).
 */

import { z } from "zod";

import { IdSchema, IsoDateTimeSchema } from "./api.ts";
import {
  PaidPlanKindSchema,
  PlanKindSchema,
  PlanLimitsSchema,
} from "./plans.ts";

/** The desktop sign-in start page, opened in the system browser with PKCE (`§11.1`). */
export const DESKTOP_SIGN_IN_PATH = "/desktop/sign-in";

export const DesktopSignInQuerySchema = z.object({
  state: z.string().min(16).max(128),
  challenge: z.string().min(32).max(128),
  port: z.coerce.number().int().min(1024).max(65_535),
});

/** `POST /v1/desktop/token` exchanges the callback code for a rolling 90-day device token. */
export const DesktopTokenRequestSchema = z.object({
  code: z.string().min(1).max(512),
  verifier: z.string().min(32).max(256),
});

export const DesktopTokenResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: IsoDateTimeSchema,
});

export const MeResponseSchema = z.object({
  user: z.object({
    id: IdSchema,
    email: z.string().min(3),
    name: z.string().nullable(),
  }),
  plan: PlanKindSchema,
  limits: PlanLimitsSchema,
  usedToday: z.number().int().nonnegative(),
  usedPeriod: z.number().int().nonnegative(),
  aiBudgetLeftMicros: z.number().int().nonnegative(),
});

export type MeResponse = z.infer<typeof MeResponseSchema>;

/** One purchasable plan as the plan screens print it (`§11.2`). */
export const BillingPlanOptionSchema = z.object({
  kind: PaidPlanKindSchema,
  priceUsd: z.number().positive(),
  applications: z.number().int().positive(),
  periodDays: z.number().int().positive(),
  /** Whether this deployment has a Stripe price id for the plan. */
  available: z.boolean(),
});

export const BillingResponseSchema = z.object({
  /** False when Stripe secrets or price ids are missing; checkout is then skipped cleanly. */
  enabled: z.boolean(),
  plan: PlanKindSchema,
  /** The Stripe subscription status, or null when the account never subscribed. */
  status: z.string().nullable(),
  currentPeriodEnd: IsoDateTimeSchema.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  /** Whether the account already has a Stripe customer, so the portal can open. */
  hasCustomer: z.boolean(),
  plans: z.array(BillingPlanOptionSchema),
});

export type BillingResponse = z.infer<typeof BillingResponseSchema>;

/** `POST /v1/billing/checkout`: the plan the person chose. */
export const BillingCheckoutRequestSchema = z.object({
  plan: PaidPlanKindSchema,
});

/** `POST /v1/billing/checkout` and `/portal`: the hosted Stripe page to open. */
export const BillingUrlResponseSchema = z.object({ url: z.url() });

/** The engine's answer after it opened that page in the system browser. */
export const BillingOpenResponseSchema = z.object({
  ok: z.literal(true),
  url: z.url(),
});

/** `POST /v1/billing/webhook`: Stripe's acknowledgement body (the event itself is signature-checked). */
export const BillingWebhookResponseSchema = z.object({
  received: z.literal(true),
  duplicate: z.boolean().optional(),
});

/** `POST /v1/quota/claim`; idempotent per application id (`§11.2`). */
export const QuotaClaimRequestSchema = z.object({
  applicationId: IdSchema,
});

export const QuotaClaimResponseSchema = z.object({
  remainingToday: z.number().int().nonnegative().nullable(),
});

export const QUOTA_REFUSAL_REASONS = [
  "daily_cap",
  "period_cap",
  "unknown_plan",
] as const;

export const QuotaRefusalSchema = z.object({
  reason: z.enum(QUOTA_REFUSAL_REASONS),
});

/** `POST /v1/quota/release`: the submit was never clicked. */
export const QuotaReleaseRequestSchema = z.object({
  applicationId: IdSchema,
});

/** What one AI call is for; the Worker records the purpose, never the content (`§11.3`). */
export const AI_PURPOSES = [
  "prep_question",
  "prep_writing",
  "prep_score",
  "interactive",
] as const;

export const AiPurposeSchema = z.enum(AI_PURPOSES);

export const AI_MODEL = "claude-haiku-5-5";

export const AiMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

/** `POST /v1/ai/messages`, forwarded to Anthropic with the server's key. */
export const AiMessagesRequestSchema = z.object({
  purpose: AiPurposeSchema,
  model: z.literal(AI_MODEL),
  maxTokens: z.number().int().positive().max(8192),
  system: z.string().optional(),
  messages: z.array(AiMessageSchema).min(1),
});

export type AiMessagesRequest = z.infer<typeof AiMessagesRequestSchema>;

export const AiUsageResponseSchema = z.object({
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
  costMicros: z.number().int().nonnegative(),
});

/** `POST /v1/push`: counts only, never a company or job name (`§13`). */
export const PUSH_KINDS = [
  "ready",
  "needs_you",
  "submitted",
  "confirmed",
] as const;

export const PushRequestSchema = z.object({
  kind: z.enum(PUSH_KINDS),
  count: z.number().int().nonnegative(),
});

/** `POST /v1/push` answers with how many subscriptions were reached, dropped as gone, or refused. */
export const PushResponseSchema = z.object({
  sent: z.number().int().nonnegative(),
  gone: z.number().int().nonnegative(),
  refused: z.number().int().nonnegative(),
});

/** `GET /v1/push/config`: the VAPID public key the phone subscribes with. Public by design, so no session is needed. */
export const PushConfigResponseSchema = z.object({
  /** The base64url public key, or null when the Worker has no VAPID configuration yet. */
  publicKey: z.string().min(1).nullable(),
});

export const PushSubscribeRequestSchema = z.object({
  endpoint: z.url(),
  p256dh: z.string().min(1),
  auth: z.string().min(1),
});

/** `POST /v1/pair/start` (desktop): the relay id, the desktop public key and the verifier of the pairing secret. */
export const PairStartRequestSchema = z.object({
  relayId: IdSchema,
  desktopPublicKey: z.string().min(1).max(512),
  /** base64url SHA-256 of the auth key; the secret itself never reaches the server (`§13`). */
  verifier: z.string().length(43),
});

export const PairStartResponseSchema = z.object({
  expiresAt: z.string(),
});

/** `POST /v1/pair/finish` (phone, signed in to the same account): the phone's key and its auth key. */
export const PairFinishRequestSchema = z.object({
  relayId: IdSchema,
  phonePublicKey: z.string().min(1).max(512),
  authKey: z.string().length(43),
});

export const PairFinishResponseSchema = z.object({
  paired: z.literal(true),
});

/** `GET /v1/pair/status?relayId=` (desktop): whether the phone has finished, with its public key once it has. */
export const PairStatusResponseSchema = z.object({
  state: z.enum(["waiting", "paired", "expired"]),
  phonePublicKey: z.string().nullable(),
});

/** `/v1/admin/*`: invite, plan and revoke, called with `ADMIN_TOKEN` (`§11.4`). */
export const AdminInviteRequestSchema = z.object({
  email: z.string().min(3),
});

export const AdminPlanRequestSchema = z.object({
  email: z.string().min(3),
  plan: PlanKindSchema,
});

export const AdminRevokeRequestSchema = z.object({
  email: z.string().min(3),
});

/** Every server route in `§15`, including the static pages and the admin and auth mounts. */
export const SERVER_ROUTES = [
  { method: "GET", path: "/desktop/sign-in" },
  { method: "POST", path: "/v1/desktop/token" },
  { method: "GET", path: "/v1/me" },
  { method: "GET", path: "/v1/billing" },
  { method: "POST", path: "/v1/billing/checkout" },
  { method: "POST", path: "/v1/billing/portal" },
  { method: "POST", path: "/v1/billing/webhook" },
  { method: "POST", path: "/v1/quota/claim" },
  { method: "POST", path: "/v1/quota/release" },
  { method: "POST", path: "/v1/ai/messages" },
  { method: "POST", path: "/v1/ai/batches" },
  { method: "GET", path: "/v1/ai/batches/:id" },
  { method: "POST", path: "/v1/push" },
  { method: "POST", path: "/v1/push/subscribe" },
  { method: "GET", path: "/v1/push/config" },
  { method: "POST", path: "/v1/pair/start" },
  { method: "POST", path: "/v1/pair/finish" },
  { method: "GET", path: "/v1/pair/status" },
  { method: "WS", path: "/v1/relay" },
  { method: "ALL", path: "/v1/admin/*" },
  { method: "ALL", path: "/api/auth/*" },
  { method: "GET", path: "/" },
  { method: "GET", path: "/download" },
  { method: "GET", path: "/app" },
  { method: "GET", path: "/app/*" },
] as const;

/** The paths the server serves as static assets (`§4.2`). */
export const SERVER_STATIC_PATHS = ["/", "/download", "/app"] as const;
