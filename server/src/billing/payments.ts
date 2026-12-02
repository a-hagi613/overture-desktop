/**
 * The small payment surface the billing routes use (`docs/SPEC.md` §11.2).
 *
 * One implementation talks to Stripe; tests use stripe-mock or a stub. A payment event is the signed, parsed
 * subset of a Stripe webhook that changes a plan, never the raw body.
 */

import type { PaidPlanKind } from "@overture/shared/plans";

/** The Stripe webhook carried a signature that does not verify, or a body that is not an event. */
export class InvalidWebhookSignatureError extends Error {
  constructor(message = "The Stripe webhook signature is invalid.") {
    super(message);
    this.name = "InvalidWebhookSignatureError";
  }
}

/** One parsed Stripe event, with only the fields a plan change needs. */
export interface PaymentEvent {
  id: string;
  type: string;
  /** The plan named by metadata, when Stripe carries it. */
  plan: PaidPlanKind | null;
  /** The plan's Stripe price id on the event's plan line. */
  priceId: string | null;
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  subscriptionStatus: string | null;
  cancelAtPeriodEnd: boolean | null;
  periodStartMs: number | null;
  periodEndMs: number | null;
  /** When Stripe created the event, in epoch milliseconds, or null when the payload omits it. */
  eventCreatedAtMs: number | null;
  mode: string | null;
  sessionId: string | null;
  invoiceId: string | null;
}

export interface CheckoutSessionRequest {
  userId: string;
  email: string;
  plan: PaidPlanKind;
  priceId: string;
  customerId: string | null;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface PortalSessionRequest {
  customerId: string;
  returnUrl: string;
}

export interface StripePayments {
  createCheckoutSession: (
    request: CheckoutSessionRequest,
  ) => Promise<{ id: string; url: string }>;
  createPortalSession: (
    request: PortalSessionRequest,
  ) => Promise<{ id: string; url: string }>;
  /** Verifies the signature, checks its window and parses the event. Throws on anything else. */
  verifyWebhook: (
    payload: string,
    signature: string | null,
  ) => Promise<PaymentEvent>;
}
