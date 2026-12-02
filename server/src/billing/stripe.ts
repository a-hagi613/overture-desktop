/**
 * The Stripe client: Checkout, the Customer Portal and signature-verified webhooks (`docs/SPEC.md` §11.2).
 *
 * Ported from Overture's `src/server/billing/stripe.ts` and trimmed to what this Worker sells. It never logs a
 * secret, a card value or a request body; a failed call throws only the path and Stripe's request id. Webhooks
 * are verified over the exact raw bytes Stripe signed, inside a five-minute clock window, before any parsing.
 */

import { z } from "zod";

import { InvalidWebhookSignatureError } from "./payments.ts";
import type { PaymentEvent, StripePayments } from "./payments.ts";
import { constantTimeEqual } from "../crypto.ts";
import { planForPriceId } from "./plans.ts";
import type { PaidPlanKind } from "@overture/shared/plans";

const REQUEST_TIMEOUT_MS = 30_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;

const signaturePartPattern = /^(?<name>[^=]+)=(?<value>.*)$/u;
const timestampPattern = /^\d+$/u;

const hostedSessionSchema = z.object({
  id: z.string().min(1),
  url: z.url(),
});

const metadataSchema = z.object({
  plan: z.string().optional(),
  user_id: z.string().optional(),
});

const paidPlanNames = ["month", "week"] as const;

function paidPlanOf(value: string | undefined): PaidPlanKind | null {
  return paidPlanNames.find((plan) => plan === value) ?? null;
}

function nonEmpty(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === "" ? null : value;
}

const lineSchema = z.object({
  amount: z.number().optional(),
  current_period_end: z.number().optional(),
  current_period_start: z.number().optional(),
  period: z
    .object({ end: z.number().optional(), start: z.number().optional() })
    .nullable()
    .optional(),
  price: z.object({ id: z.string() }).nullable().optional(),
  pricing: z
    .object({
      price_details: z.object({ price: z.string() }).nullable().optional(),
    })
    .nullable()
    .optional(),
  proration: z.boolean().nullable().optional(),
});

const eventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  created: z.number().int().optional(),
  data: z.object({
    object: z.object({
      id: z.string().optional(),
      cancel_at: z.number().nullable().optional(),
      cancel_at_period_end: z.boolean().optional(),
      client_reference_id: z.string().nullable().optional(),
      current_period_end: z.number().optional(),
      current_period_start: z.number().optional(),
      customer: z.string().nullable().optional(),
      mode: z.string().nullable().optional(),
      items: z
        .object({ data: z.array(lineSchema).optional() })
        .nullable()
        .optional(),
      lines: z
        .object({ data: z.array(lineSchema).optional() })
        .nullable()
        .optional(),
      metadata: metadataSchema.nullable().optional(),
      parent: z
        .object({
          subscription_details: z
            .object({
              metadata: metadataSchema.nullable().optional(),
              subscription: z
                .union([
                  z.string(),
                  z.object({ id: z.string() }).transform((named) => named.id),
                ])
                .nullable()
                .optional(),
            })
            .nullable()
            .optional(),
        })
        .nullable()
        .optional(),
      status: z.string().max(64).optional(),
      subscription: z
        .union([
          z.string(),
          z.object({ id: z.string() }).transform((named) => named.id),
        ])
        .nullable()
        .optional(),
      subscription_details: z
        .object({ metadata: metadataSchema.nullable().optional() })
        .nullable()
        .optional(),
    }),
  }),
});

function signatureParts(header: string) {
  let timestamp: string | null = null;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    const groups = signaturePartPattern.exec(part.trim())?.groups;
    const name = groups?.["name"];
    const value = groups?.["value"];

    if (name === undefined || value === undefined) {
      continue;
    }

    if (name === "t") {
      timestamp = value;
    }

    if (name === "v1") {
      signatures.push(value);
    }
  }

  return { signatures, timestamp };
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(message)),
  );

  return Array.from(signature, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function priceIdOf(line: z.infer<typeof lineSchema>): string | null {
  return line.pricing?.price_details?.price ?? line.price?.id ?? null;
}

/**
 * Whether a subscription is set to end at its period end.
 * @param object The subscription event's object.
 * @returns True when the boolean or the newer `cancel_at` timestamp says so.
 */
function cancelsAtPeriodEnd(
  object: z.infer<typeof eventSchema>["data"]["object"],
): boolean {
  // Stripe's 2026 API version reports a Customer Portal cancellation as `cancel_at = <period end>`
  // with `cancel_at_period_end: false`, so both shapes have to be read (`§11.2`).
  return (
    object.cancel_at_period_end === true ||
    (object.cancel_at !== null &&
      object.cancel_at !== undefined &&
      object.cancel_at > 0)
  );
}

function lineEnd(line: z.infer<typeof lineSchema>): number {
  return line.period?.end ?? line.current_period_end ?? 0;
}

function planLineOf(
  lines: readonly z.infer<typeof lineSchema>[],
  planPriceIds: readonly string[],
): z.infer<typeof lineSchema> | null {
  const priced = lines.filter((line) => priceIdOf(line) !== null);
  const [firstPriced] = priced;

  if (firstPriced === undefined) {
    return null;
  }

  const configured = priced.filter((line) => {
    const priceId = priceIdOf(line);

    return priceId !== null && planPriceIds.includes(priceId);
  });

  const billable = priced.filter(
    (line) => line.proration !== true && (line.amount ?? 0) > 0,
  );

  const configuredFirst = configured.length > 0 ? configured : billable;
  const pool = configuredFirst.length > 0 ? configuredFirst : priced;
  const [head] = pool;

  if (head === undefined) {
    return null;
  }

  let best = head;

  for (const line of pool) {
    if (lineEnd(line) > lineEnd(best)) {
      best = line;
    }
  }

  return best;
}

function subscriptionIdOf(
  object: z.infer<typeof eventSchema>["data"]["object"],
  type: string,
): string | null {
  return (
    nonEmpty(object.subscription) ??
    nonEmpty(object.parent?.subscription_details?.subscription) ??
    (type.startsWith("customer.subscription.") ? (object.id ?? null) : null)
  );
}

function eventFrom(
  parsed: z.infer<typeof eventSchema>,
  planPriceIds: readonly string[],
): PaymentEvent {
  const { object } = parsed.data;
  const subscriptionEvent = parsed.type.startsWith("customer.subscription.");

  const subscriptionMetadata =
    object.parent?.subscription_details?.metadata ??
    object.subscription_details?.metadata ??
    null;

  const userId = nonEmpty(
    object.client_reference_id ??
      subscriptionMetadata?.user_id ??
      object.metadata?.user_id,
  );

  const customerEvent =
    parsed.type === "customer.created" ||
    parsed.type === "customer.updated" ||
    parsed.type === "customer.deleted";

  const customerId = object.customer ?? (customerEvent ? object.id : null);

  const lines = [...(object.lines?.data ?? []), ...(object.items?.data ?? [])];

  let periodEndSeconds = subscriptionEvent
    ? (object.current_period_end ?? 0)
    : 0;

  let periodStartSeconds = subscriptionEvent
    ? (object.current_period_start ?? 0)
    : 0;

  for (const line of lines) {
    periodEndSeconds = Math.max(
      periodEndSeconds,
      line.period?.end ?? 0,
      line.current_period_end ?? 0,
    );
    periodStartSeconds = Math.max(
      periodStartSeconds,
      line.period?.start ?? 0,
      line.current_period_start ?? 0,
    );
  }

  const planLine = planLineOf(lines, planPriceIds);
  const isSession = parsed.type.startsWith("checkout.session.");

  return {
    cancelAtPeriodEnd: subscriptionEvent ? cancelsAtPeriodEnd(object) : null,
    customerId: customerId ?? null,
    eventCreatedAtMs:
      parsed.created === undefined ? null : parsed.created * 1000,
    id: parsed.id,
    invoiceId: parsed.type.startsWith("invoice.") ? (object.id ?? null) : null,
    mode: object.mode ?? null,
    periodEndMs: periodEndSeconds > 0 ? periodEndSeconds * 1000 : null,
    periodStartMs: periodStartSeconds > 0 ? periodStartSeconds * 1000 : null,
    plan:
      paidPlanOf(object.metadata?.plan) ??
      paidPlanOf(subscriptionMetadata?.plan),
    priceId: planLine === null ? null : priceIdOf(planLine),
    sessionId: isSession ? (object.id ?? null) : null,
    subscriptionId: subscriptionIdOf(object, parsed.type),
    subscriptionStatus: subscriptionEvent ? (object.status ?? null) : null,
    type: parsed.type,
    userId,
  };
}

export interface StripePaymentsConfig {
  secretKey: string;
  webhookSecret: string;
  apiBaseUrl: string;
  priceIds: Readonly<Record<PaidPlanKind, string | null>>;
  /** The clock's now, in epoch milliseconds; injected so signature windows are testable. */
  now: () => number;
  toleranceSeconds?: number;
}

/**
 * Builds the Stripe client.
 * @param config Secrets, endpoints, price ids and the clock.
 * @returns Checkout, portal and webhook verification.
 */
export function createStripePayments(
  config: StripePaymentsConfig,
): StripePayments {
  const apiBaseUrl = config.apiBaseUrl.replace(/\/+$/u, "");
  const toleranceSeconds = config.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;

  const planPriceIds = [config.priceIds.week, config.priceIds.month].filter(
    (priceId): priceId is string => priceId !== null,
  );

  async function postForm(
    path: string,
    form: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<z.infer<typeof hostedSessionSchema>> {
    const headers = new Headers({
      authorization: `Bearer ${config.secretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    });

    if (idempotencyKey !== undefined) {
      headers.set("idempotency-key", idempotencyKey);
    }

    const response = await fetch(`${apiBaseUrl}${path}`, {
      body: form.toString(),
      headers,
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const requestId = response.headers.get("request-id") ?? "unknown";

      throw new Error(
        `Stripe ${path} failed with ${String(response.status)} (request ${requestId})`,
      );
    }

    return hostedSessionSchema.parse(await response.json());
  }

  return {
    createCheckoutSession: async (request) => {
      const form = new URLSearchParams({
        cancel_url: request.cancelUrl,
        client_reference_id: request.userId,
        "line_items[0][price]": request.priceId,
        "line_items[0][quantity]": "1",
        "metadata[plan]": request.plan,
        "metadata[user_id]": request.userId,
        mode: "subscription",
        "subscription_data[metadata][plan]": request.plan,
        "subscription_data[metadata][user_id]": request.userId,
        success_url: request.successUrl,
      });

      if (request.customerId === null) {
        form.set("customer_email", request.email);
      } else {
        form.set("customer", request.customerId);
      }

      const session = await postForm(
        "/v1/checkout/sessions",
        form,
        request.idempotencyKey,
      );

      return { id: session.id, url: session.url };
    },
    createPortalSession: async (request) => {
      const form = new URLSearchParams({
        customer: request.customerId,
        return_url: request.returnUrl,
      });

      const session = await postForm("/v1/billing_portal/sessions", form);

      return { id: session.id, url: session.url };
    },
    verifyWebhook: async (payload, signature) => {
      if (signature === null) {
        throw new InvalidWebhookSignatureError(
          "The Stripe webhook carried no signature.",
        );
      }

      const { signatures, timestamp } = signatureParts(signature);

      if (
        timestamp === null ||
        !timestampPattern.test(timestamp) ||
        signatures.length === 0
      ) {
        throw new InvalidWebhookSignatureError(
          "The Stripe webhook signature is malformed.",
        );
      }

      const sentAt = Number(timestamp);
      const nowSeconds = Math.trunc(config.now() / 1000);

      if (Math.abs(nowSeconds - sentAt) > toleranceSeconds) {
        throw new InvalidWebhookSignatureError(
          "The Stripe webhook signature is outside its window.",
        );
      }

      const expected = await hmacHex(
        config.webhookSecret,
        `${timestamp}.${payload}`,
      );

      if (
        !signatures.some((candidate) => constantTimeEqual(expected, candidate))
      ) {
        throw new InvalidWebhookSignatureError();
      }

      let body: unknown;

      try {
        body = JSON.parse(payload);
      } catch {
        throw new InvalidWebhookSignatureError(
          "The Stripe webhook body is not JSON.",
        );
      }

      const parsed = eventSchema.safeParse(body);

      if (!parsed.success) {
        throw new InvalidWebhookSignatureError(
          "The Stripe webhook body is not an event.",
        );
      }

      return eventFrom(parsed.data, planPriceIds);
    },
  };
}

/**
 * The plan a configured price id sells, with the configured ids.
 * @param priceId The id on the event.
 * @param priceIds The configuration.
 * @returns The plan or null.
 */
export function planForConfiguredPrice(
  priceId: string | null,
  priceIds: Readonly<Record<PaidPlanKind, string | null>>,
): PaidPlanKind | null {
  return planForPriceId(priceId, priceIds);
}
