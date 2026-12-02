/**
 * Stripe billing routes (`docs/SPEC.md` §11.2): Checkout, the Customer Portal and the signed webhook.
 *
 * The desktop account step calls `/v1/billing/*` with the device token; the browser account page posts the two
 * `/account/billing/*` forms and is redirected to Stripe. When the Worker has no Stripe secrets or price ids the
 * routes answer 503 and nothing is offered, so an unconfigured deployment still works (`§11.2`).
 */

import { Hono } from "hono";
import { z } from "zod";

import {
  BillingCheckoutRequestSchema,
  BillingResponseSchema,
  BillingUrlResponseSchema,
} from "@overture/shared/server-api";
import { planLimits, planPriceUsd } from "@overture/shared/plans";
import type { PaidPlanKind } from "@overture/shared/plans";

import { stripeConfig } from "../env.ts";
import type { ServerEnv } from "../env.ts";
import {
  fail,
  originFor,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext, AppContext } from "../account-context.ts";
import { planRecordFor } from "../auth/accounts.ts";
import { checkoutIdempotencyKey } from "../billing/checkout.ts";
import { createStripePayments } from "../billing/stripe.ts";
import { InvalidWebhookSignatureError } from "../billing/payments.ts";
import type { PaymentEvent } from "../billing/payments.ts";
import { createWebhookService } from "../billing/webhooks.ts";

const MAX_WEBHOOK_BYTES = 1_000_000;

const planFormSchema = z.object({
  plan: z.enum(["week", "month"]),
});

function paymentsFor(context: AccountContext) {
  const config = stripeConfig(context.env);

  return config === null
    ? null
    : createStripePayments({ ...config, now: context.now });
}

function planOptions(context: AccountContext): {
  available: boolean;
  applications: number;
  kind: PaidPlanKind;
  periodDays: number;
  priceUsd: number;
}[] {
  const config = stripeConfig(context.env);

  return (["week", "month"] as const).map((kind) => {
    const limits = planLimits(kind);

    return {
      applications: limits.applications ?? 0,
      available: config !== null && config.priceIds[kind] !== null,
      kind,
      periodDays: limits.periodDays ?? 0,
      priceUsd: planPriceUsd(kind) ?? 0,
    };
  });
}

function billingBody(context: AccountContext, userId: string) {
  const now = context.now();
  const record = planRecordFor(context.db, userId, now);
  const plan = record?.kind ?? "trial";

  return BillingResponseSchema.parse({
    cancelAtPeriodEnd: record?.cancelAtPeriodEnd ?? false,
    currentPeriodEnd:
      record?.periodEndMs === null || record?.periodEndMs === undefined
        ? null
        : new Date(record.periodEndMs).toISOString(),
    enabled: stripeConfig(context.env) !== null,
    hasCustomer:
      record?.stripeCustomerId !== null &&
      record?.stripeCustomerId !== undefined,
    plan,
    plans: planOptions(context),
    status: record?.stripeStatus ?? null,
  });
}

function activePaidPlan(context: AccountContext, userId: string): boolean {
  const record = planRecordFor(context.db, userId, context.now());

  return (
    record !== null &&
    (record.kind === "week" || record.kind === "month") &&
    record.stripeSubscriptionId !== null &&
    record.stripeStatus !== "canceled" &&
    record.stripeStatus !== "incomplete_expired"
  );
}

async function startCheckout(
  c: AppContext,
  context: AccountContext,
  userId: string,
  email: string,
  plan: PaidPlanKind,
): Promise<Response> {
  const config = stripeConfig(context.env);
  const payments = paymentsFor(context);

  if (config === null || payments === null) {
    return fail(c, 503, "billing_disabled");
  }

  const priceId = config.priceIds[plan];

  if (priceId === null) {
    return fail(c, 503, "billing_not_configured");
  }

  if (activePaidPlan(context, userId)) {
    return fail(c, 409, "plan_active");
  }

  const origin = originFor(c, context);
  const record = planRecordFor(context.db, userId, context.now());

  // The owner (or any admin assignment) is not a customer: Checkout would charge for a plan the webhook ignores.
  if (record?.assignedBy === "admin" || record?.kind === "owner") {
    return fail(c, 409, "plan_active");
  }

  try {
    const session = await payments.createCheckoutSession({
      cancelUrl: `${origin}/account?billing=cancelled`,
      customerId: record?.stripeCustomerId ?? null,
      email,
      idempotencyKey: await checkoutIdempotencyKey(userId, plan, context.now()),
      plan,
      priceId,
      successUrl: `${origin}/account?billing=success`,
      userId,
    });

    c.header("cache-control", "no-store");

    return c.json({ url: session.url }, 200);
  } catch {
    // Never log the Stripe body: it can mention the account. The status is the signal.
    return fail(c, 502, "stripe_error");
  }
}

async function startPortal(
  c: AppContext,
  context: AccountContext,
  userId: string,
): Promise<Response> {
  const payments = paymentsFor(context);

  if (payments === null) {
    return fail(c, 503, "billing_disabled");
  }

  const record = planRecordFor(context.db, userId, context.now());

  if (
    record?.stripeCustomerId === null ||
    record?.stripeCustomerId === undefined
  ) {
    return fail(c, 409, "billing_customer_missing");
  }

  try {
    const session = await payments.createPortalSession({
      customerId: record.stripeCustomerId,
      returnUrl: `${originFor(c, context)}/account`,
    });

    c.header("cache-control", "no-store");

    return c.json({ url: session.url }, 200);
  } catch {
    return fail(c, 502, "stripe_error");
  }
}

async function readBodyCapped(
  request: Request,
  limit: number,
): Promise<string | null> {
  const stream = request.body;

  if (stream === null) {
    return "";
  }

  const chunks: Uint8Array[] = [];
  let bytes = 0;

  for await (const chunk of stream) {
    bytes += chunk.byteLength;

    if (bytes > limit) {
      return null;
    }

    chunks.push(chunk);
  }

  const body = new Uint8Array(bytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(body);
}

/**
 * Registers the billing routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function billingRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.get("/v1/billing", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    // `§11.2`: with Stripe secrets or a price id absent every billing route, this one included, is 503.
    if (stripeConfig(context.env) === null) {
      return fail(c, 503, "billing_disabled");
    }

    c.header("cache-control", "no-store");

    return c.json(billingBody(context, account.user.id), 200);
  });

  app.post("/v1/billing/checkout", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const body = await readJson(c, BillingCheckoutRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    return await startCheckout(
      c,
      context,
      account.user.id,
      account.user.email,
      body.data.plan,
    );
  });

  app.post("/v1/billing/portal", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    return await startPortal(c, context, account.user.id);
  });

  app.post("/v1/billing/webhook", async (c) => {
    const config = stripeConfig(context.env);

    if (config === null) {
      return fail(c, 503, "billing_disabled");
    }

    const declaredBytes = Number(c.req.header("content-length") ?? "0");

    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_WEBHOOK_BYTES) {
      return c.body(null, 413);
    }

    const payload = await readBodyCapped(c.req.raw, MAX_WEBHOOK_BYTES);

    if (payload === null) {
      return c.body(null, 413);
    }

    const payments = createStripePayments({ ...config, now: context.now });

    let event: PaymentEvent;

    try {
      event = await payments.verifyWebhook(
        payload,
        c.req.header("stripe-signature") ?? null,
      );
    } catch (error) {
      if (error instanceof InvalidWebhookSignatureError) {
        return c.json({ error: "invalid_signature" }, 400);
      }

      throw error;
    }

    const outcome = createWebhookService({
      db: context.db,
      now: context.now,
      priceIds: config.priceIds,
    }).handle(event);

    c.header("cache-control", "no-store");

    return c.json(
      outcome.kind === "duplicate"
        ? { duplicate: true, received: true }
        : { received: true },
      200,
    );
  });

  // The browser account page's forms (`§11.1`): a plain POST, redirected to Stripe, so no JavaScript is needed.
  app.post("/account/billing/checkout", async (c) => {
    const account = await readAccount(c, context);
    const origin = originFor(c, context);

    if (account === null) {
      return c.redirect(`${origin}/sign-in`, 303);
    }

    const body = await c.req.parseBody();
    const parsed = planFormSchema.safeParse(body);

    if (!parsed.success) {
      return c.redirect(`${origin}/account?billing=unavailable`, 303);
    }

    const response = await startCheckout(
      c,
      context,
      account.user.id,
      account.user.email,
      parsed.data.plan,
    );

    if (response.status !== 200) {
      return c.redirect(`${origin}/account?billing=unavailable`, 303);
    }

    const { url } = BillingUrlResponseSchema.parse(await response.json());

    return c.redirect(url, 303);
  });

  app.post("/account/billing/portal", async (c) => {
    const account = await readAccount(c, context);
    const origin = originFor(c, context);

    if (account === null) {
      return c.redirect(`${origin}/sign-in`, 303);
    }

    const response = await startPortal(c, context, account.user.id);

    if (response.status !== 200) {
      return c.redirect(`${origin}/account?billing=unavailable`, 303);
    }

    const { url } = BillingUrlResponseSchema.parse(await response.json());

    return c.redirect(url, 303);
  });

  return app;
}
