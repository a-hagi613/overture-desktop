/**
 * `POST /v1/push` and `POST /v1/push/subscribe` (`docs/SPEC.md` §13).
 *
 * The desktop reports counts with its device token; the server turns them into a counts-only notification and sends
 * it to each of the account's browser subscriptions. The phone registers its subscription with its session. A
 * subscription the push service reports as gone is dropped; an endpoint that belongs to another account is refused.
 */

import { eq } from "drizzle-orm";
import { Hono } from "hono";

import {
  PushRequestSchema,
  PushResponseSchema,
  PushSubscribeRequestSchema,
} from "@overture/shared/server-api";
import { pushSubscriptions } from "@overture/shared/db/server-schema";

import { randomToken } from "../crypto.ts";
import { quotaRateLimit } from "../auth/rate-limit-policy.ts";
import {
  bearerToken,
  fail,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext, AppContext } from "../account-context.ts";
import type { ServerEnv } from "../env.ts";
import { isAllowedPushEndpoint } from "../push/endpoint.ts";
import { pushMessageFor } from "../push/message.ts";
import { sendWebPush } from "../push/web-push.ts";
import type { VapidConfig } from "../push/web-push.ts";

/**
 * The VAPID configuration from the Worker's secrets, or null when any of the three is missing.
 * @param env The bindings.
 * @returns The configuration, or null.
 */
function vapidConfigFrom(env: ServerEnv): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  const subject = env.VAPID_SUBJECT;

  if (
    publicKey === undefined ||
    privateKey === undefined ||
    subject === undefined
  ) {
    return null;
  }

  return { publicKey, privateKey, subject };
}

/**
 * Registers the push routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function pushRoutes(
  context: AccountContext,
): Hono<{ Bindings: ServerEnv }> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.post("/v1/push", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    if (bearerToken(c.req.raw) === null) {
      return fail(c, 403, "device_token_required");
    }

    const limited = quotaRateLimit(context, `push:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const body = await readJson(c, PushRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const vapid = vapidConfigFrom(c.env);

    if (vapid === null) {
      return fail(c, 503, "push_not_configured");
    }

    if (body.data.count === 0) {
      return c.json(PushResponseSchema.parse({ sent: 0, gone: 0, refused: 0 }));
    }

    const message = JSON.stringify(
      pushMessageFor(body.data.kind, body.data.count),
    );

    const subscriptions = context.db
      .select({
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, account.user.id))
      .all();

    const outcomes = await Promise.all(
      subscriptions.map(async (subscription) => ({
        endpoint: subscription.endpoint,
        outcome: await attemptPush(subscription, message, vapid, context.now()),
      })),
    );

    const tally = { sent: 0, gone: 0, refused: 0 };

    for (const { endpoint, outcome } of outcomes) {
      if (outcome === "ok") {
        tally.sent += 1;
      }

      if (outcome === "gone") {
        tally.gone += 1;
        context.db
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.endpoint, endpoint))
          .run();
      }

      if (outcome === "refused") {
        tally.refused += 1;
      }
    }

    return c.json(PushResponseSchema.parse(tally));
  });

  app.post("/v1/push/subscribe", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const body = await readJson(c, PushSubscribeRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    if (!isAllowedPushEndpoint(body.data.endpoint)) {
      return fail(c, 400, "endpoint_not_allowed");
    }

    return saveSubscription(c, context, account.user.id, body.data);
  });

  return app;
}

/**
 * Sends one push and reports the outcome without throwing, so one bad endpoint never stops the others.
 * @param subscription The browser's subscription.
 * @param message The notification JSON.
 * @param vapid The VAPID configuration.
 * @param nowMs The current time.
 * @returns The outcome.
 */
async function attemptPush(
  subscription: { endpoint: string; p256dh: string; auth: string },
  message: string,
  vapid: VapidConfig,
  nowMs: number,
): Promise<"ok" | "gone" | "refused"> {
  try {
    return await sendWebPush(subscription, message, vapid, nowMs);
  } catch {
    return "refused";
  }
}

/**
 * Stores a subscription, or refreshes its keys. An endpoint already held by another account is refused.
 * @param c The request context.
 * @param context The shared route context.
 * @param userId The signed-in account.
 * @param input The endpoint and the browser's keys.
 * @returns The response.
 */
function saveSubscription(
  c: AppContext,
  context: AccountContext,
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string },
): Response {
  const existing = context.db
    .select({ userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, input.endpoint))
    .get();

  if (existing !== undefined && existing.userId !== userId) {
    return fail(c, 409, "endpoint_in_use");
  }

  if (existing === undefined) {
    context.db
      .insert(pushSubscriptions)
      .values({
        id: randomToken(16),
        userId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        createdAt: new Date(context.now()).toISOString(),
      })
      .run();
  } else {
    context.db
      .update(pushSubscriptions)
      .set({ p256dh: input.p256dh, auth: input.auth })
      .where(eq(pushSubscriptions.endpoint, input.endpoint))
      .run();
  }

  return c.body(null, 204);
}
