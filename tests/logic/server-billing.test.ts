import { describe, expect, test } from "bun:test";

import {
  PLAN_PRICES_USD,
  formatUsd,
  planLimits,
  planPriceUsd,
} from "@overture/shared/plans";
import { checkoutIdempotencyKey } from "@overture/server/billing/checkout";
import {
  ignoreReason,
  paidPlanFor,
  periodEndFor,
  planChangeFor,
  planExpired,
  planForPriceId,
} from "@overture/server/billing/plans";
import type { PlanState } from "@overture/server/billing/plans";
import { InvalidWebhookSignatureError } from "@overture/server/billing/payments";
import { createStripePayments } from "@overture/server/billing/stripe";
import { stripeConfig } from "@overture/server/env";

const SECRET = "whsec_test_only_not_a_real_secret";
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const PRICES = { month: "price_month_test", week: "price_week_test" } as const;

function eventBody(
  overrides: Record<string, string | number | boolean | null> = {},
) {
  return JSON.stringify({
    created: Math.trunc(NOW / 1000),
    data: {
      object: {
        client_reference_id: "usr_1",
        customer: "cus_1",
        id: "cs_test_1",
        metadata: { plan: "week", user_id: "usr_1" },
        mode: "subscription",
        ...overrides,
      },
    },
    id: "evt_1",
    type: "checkout.session.completed",
  });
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

async function signed(payload: string, atSeconds = Math.trunc(NOW / 1000)) {
  return `t=${String(atSeconds)},v1=${await hmacHex(SECRET, `${String(atSeconds)}.${payload}`)}`;
}

function payments() {
  return createStripePayments({
    apiBaseUrl: "https://api.stripe.test",
    now: () => NOW,
    priceIds: PRICES,
    secretKey: "sk_test_not_a_real_key",
    webhookSecret: SECRET,
  });
}

/**
 * Asserts that verifying a webhook throws the signature error.
 * @param verification The verification promise.
 */
async function expectInvalid(verification: Promise<unknown>): Promise<void> {
  let caught: unknown;

  try {
    await verification;
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(InvalidWebhookSignatureError);
}

const BASE_STATE: PlanState = {
  assignedBy: "invite",
  cancelAtPeriodEnd: false,
  kind: "trial",
  periodEndMs: null,
  stripeCustomerId: null,
  stripeEventAt: null,
  stripeStatus: null,
  stripeSubscriptionId: null,
};

describe("§11.2 Overture's plans and prices", () => {
  test("keeps the plans and prices the previous Overture app sold", () => {
    expect(PLAN_PRICES_USD).toEqual({ month: 29.99, week: 9.99 });
    expect(formatUsd(9.99)).toBe("$9.99");
    expect(formatUsd(29.99)).toBe("$29.99");
    expect(planPriceUsd("month")).toBe(29.99);
    expect(planPriceUsd("trial")).toBeNull();
    expect(planLimits("week")).toMatchObject({
      applications: 50,
      periodDays: 7,
    });
    expect(planLimits("month")).toMatchObject({
      applications: 250,
      periodDays: 30,
    });
  });

  test("maps only configured price ids to a plan", () => {
    expect(planForPriceId("price_week_test", PRICES)).toBe("week");
    expect(planForPriceId("price_month_test", PRICES)).toBe("month");
    expect(planForPriceId("price_other", PRICES)).toBeNull();
    expect(planForPriceId(null, PRICES)).toBeNull();
    expect(
      planForPriceId("price_week_test", { month: null, week: null }),
    ).toBeNull();
  });

  test("a plan's period ends after its own number of days", () => {
    expect(periodEndFor("week", NOW)).toBe(NOW + 7 * 86_400_000);
    expect(periodEndFor("month", NOW)).toBe(NOW + 30 * 86_400_000);
  });

  test("billing is off until both secrets and the price ids are configured", () => {
    expect(stripeConfig({})).toBeNull();
    expect(stripeConfig({ STRIPE_SECRET_KEY: "sk_test_x" })).toBeNull();
    expect(
      stripeConfig({
        STRIPE_SECRET_KEY: "sk_live_not_allowed",
        STRIPE_WEBHOOK_SECRET: "whsec_x",
      }),
    ).toBeNull();
    expect(
      stripeConfig({
        STRIPE_SECRET_KEY: "sk_test_x",
        STRIPE_WEBHOOK_SECRET: "whsec_x",
      }),
    ).toBeNull();
    // A deployment missing one price id is not half-on: §11.2 disables every billing route when the price
    // ids are absent, so the account page offers the trial instead of claiming the server sells no plans.
    expect(
      stripeConfig({
        STRIPE_PRICE_WEEK: "price_week",
        STRIPE_SECRET_KEY: "sk_test_x",
        STRIPE_WEBHOOK_SECRET: "whsec_x",
      }),
    ).toBeNull();
    expect(
      stripeConfig({
        STRIPE_API_BASE_URL: "http://127.0.0.1:12111/",
        STRIPE_PRICE_MONTH: "price_month",
        STRIPE_PRICE_WEEK: "price_week",
        STRIPE_SECRET_KEY: "sk_test_x",
        STRIPE_WEBHOOK_SECRET: "whsec_x",
      }),
    ).toEqual({
      apiBaseUrl: "http://127.0.0.1:12111",
      priceIds: { month: "price_month", week: "price_week" },
      secretKey: "sk_test_x",
      webhookSecret: "whsec_x",
    });
  });
});

describe("§11.2 signed Stripe webhooks", () => {
  test("verifies the exact bytes and parses the event", async () => {
    const payload = eventBody();

    const event = await payments().verifyWebhook(
      payload,
      await signed(payload),
    );

    expect(event).toMatchObject({
      customerId: "cus_1",
      id: "evt_1",
      mode: "subscription",
      plan: "week",
      sessionId: "cs_test_1",
      type: "checkout.session.completed",
      userId: "usr_1",
    });
  });

  test("refuses a missing, malformed, wrong or stale signature", async () => {
    const payload = eventBody();
    const good = await signed(payload);
    const valid = payments();
    const stale = await signed(payload, Math.trunc(NOW / 1000) - 301);

    await expectInvalid(valid.verifyWebhook(payload, null));
    await expectInvalid(valid.verifyWebhook(payload, "t=1"));
    await expectInvalid(valid.verifyWebhook(payload, "nope"));
    await expectInvalid(valid.verifyWebhook(`${payload} `, good));
    await expectInvalid(valid.verifyWebhook(payload, stale));
  });

  test("refuses a signed body that is not a Stripe event", async () => {
    const payload = JSON.stringify({ hello: "world" });

    await expectInvalid(
      payments().verifyWebhook(payload, await signed(payload)),
    );
  });

  test("reads a cancellation scheduled for the period end from `cancel_at`", async () => {
    // Stripe's 2026 API version reports a Customer Portal cancellation as `cancel_at = <period end>`
    // with `cancel_at_period_end: false`, so reading only the old boolean loses the cancellation.
    const periodEnd = Math.trunc(NOW / 1000) + 7 * 86_400;

    const payload = JSON.stringify({
      created: Math.trunc(NOW / 1000),
      data: {
        object: {
          cancel_at: periodEnd,
          cancel_at_period_end: false,
          customer: "cus_1",
          current_period_end: periodEnd,
          current_period_start: Math.trunc(NOW / 1000),
          id: "sub_1",
          items: {
            data: [
              {
                current_period_end: periodEnd,
                price: { id: "price_week_test" },
              },
            ],
          },
          metadata: { plan: "week", user_id: "usr_1" },
          status: "active",
        },
      },
      id: "evt_cancel_at",
      type: "customer.subscription.updated",
    });

    const event = await payments().verifyWebhook(
      payload,
      await signed(payload),
    );

    expect(event.cancelAtPeriodEnd).toBe(true);
  });

  test("reads the plan price line and ignores a proration credit", async () => {
    const payload = JSON.stringify({
      created: Math.trunc(NOW / 1000),
      data: {
        object: {
          customer: "cus_1",
          id: "in_1",
          lines: {
            data: [
              {
                amount: -500,
                period: { end: Math.trunc(NOW / 1000) + 30 * 86_400 },
                price: { id: "price_month_test" },
                proration: true,
              },
              {
                amount: 2999,
                period: { end: Math.trunc(NOW / 1000) + 30 * 86_400 },
                price: { id: "price_month_test" },
                proration: false,
              },
            ],
          },
          subscription: "sub_1",
        },
      },
      id: "evt_invoice",
      type: "invoice.paid",
    });

    const event = await payments().verifyWebhook(
      payload,
      await signed(payload),
    );

    expect(event.priceId).toBe("price_month_test");
    expect(event.periodEndMs).toBe(
      (Math.trunc(NOW / 1000) + 30 * 86_400) * 1000,
    );
    expect(event.invoiceId).toBe("in_1");
    expect(event.subscriptionId).toBe("sub_1");
  });
});

describe("§11.2 plan changes from Stripe events", () => {
  test("an invoice grants the plan the price sells", () => {
    const change = planChangeFor(
      BASE_STATE,
      {
        cancelAtPeriodEnd: null,
        customerId: "cus_1",
        eventCreatedAtMs: NOW,
        id: "evt_invoice",
        invoiceId: "in_1",
        mode: null,
        periodEndMs: NOW + 7 * 86_400_000,
        periodStartMs: NOW,
        plan: null,
        priceId: "price_week_test",
        sessionId: null,
        subscriptionId: "sub_1",
        subscriptionStatus: null,
        type: "invoice.paid",
        userId: "usr_1",
      },
      PRICES,
      NOW,
    );

    expect(change).toMatchObject({
      cancelAtPeriodEnd: false,
      kind: "week",
      periodEndMs: NOW + 7 * 86_400_000,
      stripeStatus: "active",
      stripeSubscriptionId: "sub_1",
    });
  });

  test("a cancelled subscription returns the account to the trial", () => {
    const paid: PlanState = {
      ...BASE_STATE,
      assignedBy: "stripe",
      kind: "month",
      periodEndMs: NOW + 86_400_000,
      stripeSubscriptionId: "sub_1",
      stripeStatus: "active",
    };

    const change = planChangeFor(
      paid,
      {
        cancelAtPeriodEnd: null,
        customerId: "cus_1",
        eventCreatedAtMs: NOW + 1000,
        id: "evt_delete",
        invoiceId: null,
        mode: null,
        periodEndMs: NOW + 86_400_000,
        periodStartMs: null,
        plan: "month",
        priceId: "price_month_test",
        sessionId: null,
        subscriptionId: "sub_1",
        subscriptionStatus: "canceled",
        type: "customer.subscription.deleted",
        userId: "usr_1",
      },
      PRICES,
      NOW,
    );

    expect(change).toMatchObject({
      kind: "trial",
      periodEndMs: null,
      stripeSubscriptionId: null,
    });
  });

  test("an admin assignment wins and a stale subscription event never regresses a newer one", () => {
    const admin: PlanState = {
      ...BASE_STATE,
      assignedBy: "admin",
      kind: "owner",
    };

    expect(
      ignoreReason(admin, {
        cancelAtPeriodEnd: null,
        customerId: null,
        eventCreatedAtMs: NOW,
        id: "evt",
        invoiceId: null,
        mode: null,
        periodEndMs: null,
        periodStartMs: null,
        plan: "month",
        priceId: "price_month_test",
        sessionId: null,
        subscriptionId: "sub_1",
        subscriptionStatus: "active",
        type: "customer.subscription.updated",
        userId: "usr_1",
      }),
    ).toBe("admin_locked");

    const newer: PlanState = {
      ...BASE_STATE,
      assignedBy: "stripe",
      stripeEventAt: NOW + 10_000,
    };

    expect(
      ignoreReason(newer, {
        cancelAtPeriodEnd: null,
        customerId: null,
        eventCreatedAtMs: NOW,
        id: "evt_old",
        invoiceId: null,
        mode: null,
        periodEndMs: null,
        periodStartMs: null,
        plan: "week",
        priceId: "price_week_test",
        sessionId: null,
        subscriptionId: "sub_1",
        subscriptionStatus: "active",
        type: "customer.subscription.updated",
        userId: "usr_1",
      }),
    ).toBe("stale");
  });

  test("the price id wins over plan metadata on a subscription switch", () => {
    expect(
      paidPlanFor(
        {
          cancelAtPeriodEnd: null,
          customerId: null,
          eventCreatedAtMs: NOW,
          id: "evt",
          invoiceId: null,
          mode: null,
          periodEndMs: null,
          periodStartMs: null,
          plan: "week",
          priceId: "price_month_test",
          sessionId: null,
          subscriptionId: "sub_1",
          subscriptionStatus: "active",
          type: "customer.subscription.updated",
          userId: "usr_1",
        },
        PRICES,
      ),
    ).toBe("month");
  });

  test("a paid period that ran out expires; an admin one never does", () => {
    expect(
      planExpired(
        {
          ...BASE_STATE,
          assignedBy: "stripe",
          kind: "week",
          periodEndMs: NOW - 1,
        },
        NOW,
      ),
    ).toBe(true);
    expect(
      planExpired(
        {
          ...BASE_STATE,
          assignedBy: "admin",
          kind: "week",
          periodEndMs: NOW - 1,
        },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("§11.2 Checkout idempotency", () => {
  test("a double click in one bucket is one Stripe request", async () => {
    const first = await checkoutIdempotencyKey("usr_1", "week", NOW);

    expect(await checkoutIdempotencyKey("usr_1", "week", NOW + 1000)).toBe(
      first,
    );
    expect(
      await checkoutIdempotencyKey("usr_1", "week", NOW + 10 * 60_000),
    ).not.toBe(first);
    expect(await checkoutIdempotencyKey("usr_2", "week", NOW)).not.toBe(first);
    expect(await checkoutIdempotencyKey("usr_1", "month", NOW)).not.toBe(first);
    expect(first).toMatch(/^checkout:[0-9a-f]{64}$/u);
  });
});
