/**
 * `POST /v1/quota/claim` and `/v1/quota/release` (`docs/SPEC.md` §11.2).
 *
 * Claiming is the server's half of "no claim, no submit". A claim is idempotent per `(user, applicationId)` and
 * the whole decision runs in one `transactionSync`, so two racing claims can never both spend the last slot.
 */

import { and, eq } from "drizzle-orm";
import { Hono } from "hono";

import {
  QuotaClaimRequestSchema,
  QuotaClaimResponseSchema,
  QuotaRefusalSchema,
  QuotaReleaseRequestSchema,
} from "@overture/shared/server-api";
import { plans, quotaClaims } from "@overture/shared/db/server-schema";

import { randomToken } from "../crypto.ts";
import {
  planFromRow,
  CLAIM_ACTIVE,
  CLAIM_RELEASED,
  decideClaim,
  utcDay,
} from "../quota.ts";
import { claimCountsFrom } from "../ai/usage-store.ts";
import { quotaRateLimit } from "../auth/rate-limit-policy.ts";
import type { ServerEnv } from "../env.ts";
import {
  fail,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";

interface ClaimOutcome {
  status: 200 | 429;
  body: { remainingToday: number | null } | { reason: string };
}

/**
 * Registers the quota routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function quotaRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.post("/v1/quota/claim", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = quotaRateLimit(context, `claim:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const body = await readJson(c, QuotaClaimRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const now = context.now();
    const userId = account.user.id;

    const outcome = context.db.transaction((tx): ClaimOutcome => {
      const planRow = tx
        .select({ kind: plans.kind })
        .from(plans)
        .where(eq(plans.userId, userId))
        .get();

      let storedKind = planRow?.kind;

      if (storedKind === undefined) {
        storedKind = "trial";
        tx.insert(plans)
          .values({
            userId,
            kind: storedKind,
            assignedAt: new Date(now).toISOString(),
            assignedBy: "default",
          })
          .run();
      }

      const plan = planFromRow(storedKind);

      if (plan === null) {
        return { status: 429, body: { reason: "unknown_plan" } };
      }

      const counts = claimCountsFrom(tx, userId, plan, now);

      const existing = tx
        .select({ id: quotaClaims.id, state: quotaClaims.state })
        .from(quotaClaims)
        .where(
          and(
            eq(quotaClaims.userId, userId),
            eq(quotaClaims.applicationId, body.data.applicationId),
          ),
        )
        .get();

      let existingState: "active" | "released" | null = null;

      if (existing !== undefined) {
        existingState = existing.state === CLAIM_ACTIVE ? "active" : "released";
      }

      const decision = decideClaim({
        plan,
        usedToday: counts.usedToday,
        usedPeriod: counts.usedPeriod,
        existing: existingState,
      });

      if (!decision.allowed) {
        return {
          status: 429,
          body: { reason: decision.reason },
        };
      }

      const at = new Date(now).toISOString();
      const day = utcDay(now);

      if (existing === undefined) {
        tx.insert(quotaClaims)
          .values({
            id: `qc_${randomToken(12)}`,
            userId,
            applicationId: body.data.applicationId,
            day,
            state: CLAIM_ACTIVE,
            createdAt: at,
            releasedAt: null,
          })
          .run();
      } else if (decision.counts) {
        tx.update(quotaClaims)
          .set({
            day,
            state: CLAIM_ACTIVE,
            createdAt: at,
            releasedAt: null,
          })
          .where(eq(quotaClaims.id, existing.id))
          .run();
      }

      return {
        status: 200,
        body: { remainingToday: decision.remainingToday },
      };
    });

    if (outcome.status === 429) {
      return c.json(QuotaRefusalSchema.parse(outcome.body), 429);
    }

    return c.json(QuotaClaimResponseSchema.parse(outcome.body), 200);
  });

  app.post("/v1/quota/release", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = quotaRateLimit(context, `release:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const body = await readJson(c, QuotaReleaseRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const claim = context.db
      .select({ id: quotaClaims.id, state: quotaClaims.state })
      .from(quotaClaims)
      .where(
        and(
          eq(quotaClaims.userId, account.user.id),
          eq(quotaClaims.applicationId, body.data.applicationId),
        ),
      )
      .get();

    if (claim === undefined || claim.state !== CLAIM_ACTIVE) {
      return c.json({ released: false }, 200);
    }

    context.db
      .update(quotaClaims)
      .set({
        state: CLAIM_RELEASED,
        releasedAt: new Date(context.now()).toISOString(),
      })
      .where(eq(quotaClaims.id, claim.id))
      .run();

    return c.json({ released: true }, 200);
  });

  app.all("/v1/quota/*", (c) => fail(c, 404, "not_found"));

  return app;
}
