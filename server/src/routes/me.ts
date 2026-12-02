/**
 * `GET /v1/me` (`docs/SPEC.md` §11.2): the account, plan, limits and the two counters the engine caches.
 */

import { MeResponseSchema } from "@overture/shared/server-api";
import { planLimits } from "@overture/shared/plans";
import { Hono } from "hono";

import { planRowFor } from "../auth/accounts.ts";
import { budgetLeftMicros } from "../ai/budget.ts";
import { monthSpendMicros, claimCounts } from "../ai/usage-store.ts";
import { planFromRow, utcMonth } from "../quota.ts";
import { monthlyAiBudgetMicros } from "../env.ts";
import type { ServerEnv } from "../env.ts";
import { readAccount, unauthorized } from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";

/**
 * Registers `GET /v1/me`.
 * @param context The shared route context.
 * @returns The router.
 */
export function meRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.get("/v1/me", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const now = context.now();
    const storedPlan = planRowFor(context.db, account.user.id, now);
    const plan = planFromRow(storedPlan ?? "") ?? "trial";
    const counts = claimCounts(context.db, account.user.id, plan, now);
    const spend = monthSpendMicros(context.db, account.user.id, utcMonth(now));

    return c.json(
      MeResponseSchema.parse({
        user: {
          id: account.user.id,
          email: account.user.email,
          name: account.user.name,
        },
        plan,
        limits: planLimits(plan),
        usedToday: counts.usedToday,
        usedPeriod: counts.usedPeriod,
        aiBudgetLeftMicros: budgetLeftMicros(
          monthlyAiBudgetMicros(context.env),
          spend,
        ),
      }),
      200,
    );
  });

  return app;
}
